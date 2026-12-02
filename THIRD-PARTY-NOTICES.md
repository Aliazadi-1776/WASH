# Third-party notices

WASH uses system OpenSSH; it does not bundle or replace OpenSSH cryptography.

The portable distributions include the official Node.js runtime and its complete
license at `tools/node/LICENSE`. OpenTUI Core is MIT licensed; the production
JavaScript packages retain their licenses in `node_modules/`. The Rust dependency
license files and package metadata are collected under `licenses/rust/` when a
portable bundle is built. `Cargo.lock` and `package-lock.json` record exact versions.

The Linux desktop app dynamically links the system GTK4 and VTE GTK4 libraries; their notices and source are provided by the system packages. Upstream projects: https://gitlab.gnome.org/GNOME/gtk and https://gitlab.gnome.org/GNOME/vte. Rust GTK/VTE binding notices are included under `licenses/rust/`.

The WASH application and supplied blueprint do not currently declare an open-source
license. A public repository is readable and buildable; it does not by itself grant
permission to redistribute or modify those works. Third-party licenses apply to
their respective components. See the original blueprint separately for its scope.
