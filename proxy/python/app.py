"""PureLuker Stateless CORS Proxy (Python FastAPI + httpx). License: AGPL-3.0-only."""
import os
from typing import Dict, Optional

import httpx
from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

PROXY_KEY = os.getenv("PURELUKER_PROXY_KEY", "")
ALLOW_ORIGIN = os.getenv("CORS_ALLOW_ORIGIN", "*")

HOP_BY_HOP = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "host", "content-length",
}

app = FastAPI(title="PureLuker Stateless CORS Proxy", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=[ALLOW_ORIGIN] if ALLOW_ORIGIN != "*" else ["*"],
    allow_methods=["GET", "POST", "OPTIONS"],
    allow_headers=["Content-Type", "Authorization", "X-PureLuker-Proxy-Key"],
    expose_headers=["Content-Type", "X-Upstream-Status"],
)


class ProxySpec(BaseModel):
    url: str
    method: str = "POST"
    headers: Dict[str, str] = {}
    body: Optional[str] = None


@app.get("/v1/health")
async def health():
    return {"ok": True, "service": "pureluker-cors-proxy", "runtime": "python", "version": "1"}


@app.post("/v1/proxy")
async def proxy(
    spec: ProxySpec,
    x_pureluker_proxy_key: Optional[str] = Header(default=None),
    authorization: Optional[str] = Header(default=None),
):
    if PROXY_KEY:
        bearer = authorization[7:] if authorization and authorization.startswith("Bearer ") else None
        if x_pureluker_proxy_key != PROXY_KEY and bearer != PROXY_KEY:
            raise HTTPException(status_code=401, detail="Unauthorized")

    if not spec.url.lower().startswith(("http://", "https://")):
        raise HTTPException(status_code=400, detail="url must be http(s)")

    out_headers = {k: v for k, v in spec.headers.items() if k.lower() not in HOP_BY_HOP}
    method = spec.method.upper()

    client = httpx.AsyncClient(timeout=None)
    req = client.build_request(
        method,
        spec.url,
        headers=out_headers,
        content=None if method in ("GET", "HEAD") else spec.body,
    )
    resp = await client.send(req, stream=True)

    resp_headers = {
        k: v
        for k, v in resp.headers.items()
        if k.lower() not in HOP_BY_HOP and not k.lower().startswith("access-control-")
    }
    resp_headers["X-Upstream-Status"] = str(resp.status_code)

    async def stream_gen():
        try:
            async for chunk in resp.aiter_bytes():
                yield chunk
        finally:
            await resp.aclose()
            await client.aclose()

    return StreamingResponse(stream_gen(), status_code=resp.status_code, headers=resp_headers)
