// PureLuker Stateless CORS Proxy (Single-File Go, Zero External Dependencies)
// License: AGPL-3.0-only
package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"io"
	"log"
	"net"
	"net/http"
	"net/url"
	"os"
	"strconv"
	"strings"
	"time"
)

type proxySpec struct {
	URL        string            `json:"url"`
	Method     string            `json:"method"`
	Headers    map[string]string `json:"headers"`
	Body       string            `json:"body"`
	BodyBase64 string            `json:"bodyBase64"`
	Request    *proxySpec        `json:"request"`
}

var hopByHop = map[string]bool{
	"connection": true, "keep-alive": true, "proxy-authenticate": true,
	"proxy-authorization": true, "te": true, "trailers": true,
	"transfer-encoding": true, "upgrade": true, "host": true, "content-length": true,
}

func envOr(k, fallback string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return fallback
}

func isBlockedPrivateTarget(u *url.URL) bool {
	host := strings.ToLower(u.Hostname())
	if host == "" || host == "localhost" || strings.HasSuffix(host, ".local") {
		return true
	}
	if ip := net.ParseIP(host); ip != nil {
		if ip.IsLoopback() || ip.IsPrivate() || ip.IsLinkLocalUnicast() || ip.IsLinkLocalMulticast() || ip.IsUnspecified() {
			return true
		}
	}
	return false
}

func setCors(w http.ResponseWriter, origin string) {
	w.Header().Set("Access-Control-Allow-Origin", origin)
	w.Header().Set("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type, Authorization, X-PureLuker-Proxy-Key")
	w.Header().Set("Access-Control-Expose-Headers", "Content-Type, X-Upstream-Status")
}

func writeJSON(w http.ResponseWriter, origin string, status int, v any) {
	setCors(w, origin)
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	host := envOr("HOST", "127.0.0.1")
	port := envOr("PORT", "8787")
	proxyKey := os.Getenv("PURELUKER_PROXY_KEY")
	allowOrigin := envOr("CORS_ALLOW_ORIGIN", "*")
	allowPrivate := os.Getenv("ALLOW_PRIVATE_UPSTREAM") == "1"

	client := &http.Client{Timeout: 0}

	mux := http.NewServeMux()
	mux.HandleFunc("/v1/health", func(w http.ResponseWriter, r *http.Request) {
		setCors(w, allowOrigin)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		writeJSON(w, allowOrigin, http.StatusOK, map[string]any{
			"ok": true, "status": "ok", "protocol": "pure-luker-generation-proxy", "protocolVersion": 1,
			"service": "pureluker-cors-proxy", "runtime": "go", "version": "1",
		})
	})

	mux.HandleFunc("/v1/proxy", func(w http.ResponseWriter, r *http.Request) {
		setCors(w, allowOrigin)
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.Method != http.MethodPost {
			writeJSON(w, allowOrigin, http.StatusMethodNotAllowed, map[string]string{"error": "Method not allowed"})
			return
		}
		if proxyKey != "" {
			got := r.Header.Get("X-PureLuker-Proxy-Key")
			auth := r.Header.Get("Authorization")
			if got != proxyKey && auth != "Bearer "+proxyKey {
				writeJSON(w, allowOrigin, http.StatusUnauthorized, map[string]string{"error": "Unauthorized"})
				return
			}
		}

		var rawSpec proxySpec
		if err := json.NewDecoder(io.LimitReader(r.Body, 16<<20)).Decode(&rawSpec); err != nil {
			writeJSON(w, allowOrigin, http.StatusBadRequest, map[string]string{"error": "Invalid JSON: " + err.Error()})
			return
		}
		spec := rawSpec
		if rawSpec.Request != nil {
			spec = *rawSpec.Request
		}
		targetURL, parseErr := url.Parse(spec.URL)
		if parseErr != nil || (targetURL.Scheme != "http" && targetURL.Scheme != "https") || targetURL.Host == "" {
			writeJSON(w, allowOrigin, http.StatusBadRequest, map[string]string{"error": "url must be http(s)"})
			return
		}
		if proxyKey == "" && !allowPrivate && isBlockedPrivateTarget(targetURL) {
			writeJSON(w, allowOrigin, http.StatusForbidden, map[string]string{"error": "private/loopback upstream targets require PURELUKER_PROXY_KEY or ALLOW_PRIVATE_UPSTREAM=1"})
			return
		}
		method := strings.ToUpper(spec.Method)
		if method == "" {
			method = http.MethodPost
		}

		var bodyReader io.Reader
		if method != http.MethodGet && method != http.MethodHead {
			if spec.BodyBase64 != "" {
				decoded, decErr := base64.StdEncoding.DecodeString(spec.BodyBase64)
				if decErr != nil {
					writeJSON(w, allowOrigin, http.StatusBadRequest, map[string]string{"error": "Invalid bodyBase64: " + decErr.Error()})
					return
				}
				bodyReader = bytes.NewReader(decoded)
			} else if spec.Body != "" {
				bodyReader = strings.NewReader(spec.Body)
			}
		}
		upReq, err := http.NewRequestWithContext(r.Context(), method, targetURL.String(), bodyReader)
		if err != nil {
			writeJSON(w, allowOrigin, http.StatusBadRequest, map[string]string{"error": "invalid upstream request"})
			return
		}
		for k, v := range spec.Headers {
			if !hopByHop[strings.ToLower(k)] {
				upReq.Header.Set(k, v)
			}
		}

		resp, err := client.Do(upReq)
		if err != nil {
			log.Printf("upstream error: %v", err)
			writeJSON(w, allowOrigin, http.StatusBadGateway, map[string]string{"error": "upstream request failed"})
			return
		}
		defer resp.Body.Close()

		for k, vals := range resp.Header {
			lk := strings.ToLower(k)
			if hopByHop[lk] || strings.HasPrefix(lk, "access-control-") {
				continue
			}
			for _, v := range vals {
				w.Header().Add(k, v)
			}
		}
		w.Header().Set("X-Upstream-Status", strconv.Itoa(resp.StatusCode))
		setCors(w, allowOrigin)
		w.WriteHeader(resp.StatusCode)

		flusher, canFlush := w.(http.Flusher)
		buf := make([]byte, 4096)
		for {
			n, readErr := resp.Body.Read(buf)
			if n > 0 {
				if _, writeErr := w.Write(buf[:n]); writeErr != nil {
					return
				}
				if canFlush {
					flusher.Flush()
				}
			}
			if readErr != nil {
				return
			}
		}
	})

	srv := &http.Server{
		Addr:              host + ":" + port,
		Handler:           mux,
		ReadHeaderTimeout: 15 * time.Second,
	}
	log.Printf("[pureluker-cors-proxy] listening on http://%s:%s", host, port)
	log.Fatal(srv.ListenAndServe())
}
