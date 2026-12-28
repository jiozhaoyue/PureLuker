{
  description = "PureLuker / PureTavern — backend-free static Web/PWA, thin multi-platform shell & stateless CORS proxy (AGPL-3.0-only)";

  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    flake-utils.url = "github:numtide/flake-utils";
  };

  outputs = { self, nixpkgs, flake-utils }:
    flake-utils.lib.eachSystem [ "x86_64-linux" "aarch64-linux" "x86_64-darwin" "aarch64-darwin" ] (system:
      let
        pkgs = nixpkgs.legacyPackages.${system};
        pkgMeta = builtins.fromJSON (builtins.readFile ./package.json);
        version = pkgMeta.version;
        isLinux = pkgs.stdenv.isLinux;
        arch = if pkgs.stdenv.hostPlatform.isAarch64 then "aarch64" else "x86_64";
      in {
        packages = {
          pureluker-proxy = pkgs.buildGoModule {
            pname = "pureluker-proxy";
            inherit version;
            src = ./proxy/go;
            vendorHash = null;
            meta = with pkgs.lib; {
              description = "Stateless CORS proxy for PureLuker / PureTavern";
              homepage = "https://github.com/jiozhaoyue/PureLuker";
              license = licenses.agpl3Only;
              mainProgram = "pureluker-proxy";
            };
          };

          pureluker-cli = pkgs.writeShellApplication {
            name = "pureluker-cli";
            runtimeInputs = [ pkgs.nodejs_22 ];
            text = ''
              exec node ${./packages/pureluker-cli/bin/pureluker.mjs} "$@"
            '';
          };

          default = self.packages.${system}.pureluker-proxy;
        } // pkgs.lib.optionalAttrs isLinux {
          pureluker-install = pkgs.writeShellApplication {
            name = "pureluker-install";
            runtimeInputs = [ pkgs.curl pkgs.gnutar pkgs.gzip pkgs.coreutils ];
            text = ''
              exec bash ${./scripts/install-linux.sh} --arch ${arch} "$@"
            '';
          };
        };

        apps = {
          default = {
            type = "app";
            program = "${self.packages.${system}.pureluker-proxy}/bin/pureluker-proxy";
          };
          pureluker-proxy = {
            type = "app";
            program = "${self.packages.${system}.pureluker-proxy}/bin/pureluker-proxy";
          };
          pureluker-cli = {
            type = "app";
            program = "${self.packages.${system}.pureluker-cli}/bin/pureluker-cli";
          };
        };

        devShells.default = pkgs.mkShell {
          packages = with pkgs; [ nodejs_22 go rustc cargo pkg-config ]
            ++ pkgs.lib.optionals isLinux [ webkitgtk_4_1 gtk3 librsvg patchelf ];
        };
      });
}
