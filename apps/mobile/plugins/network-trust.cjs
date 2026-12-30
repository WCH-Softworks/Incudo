/**
 * What the app trusts to be the server it asked for: the system's certificates, and ISRG Root X1 (`certs/`).
 *
 * Android 7.0's own list predates that root, and GitHub's raw file host presents a Let's Encrypt certificate that ends
 * in it, so adding a source failed there with "Trust anchor for certification path not found" (measured on an API 24
 * emulator, 2026-12-30; the same download worked once the root was trusted). Later Androids have it already.
 *
 * A network security config makes Android ignore `usesCleartextTraffic`, which the debug manifests set so a development
 * build can reach Metro over http. The debug variants therefore get the same file with cleartext allowed; the release
 * keeps Android's default, https only.
 */

const { withAndroidManifest, withDangerousMod } = require('expo/config-plugins');
const fs = require('node:fs');
const path = require('node:path');

const CERTIFICATE = path.join(__dirname, '..', 'certs', 'isrg-root-x1.pem');

const networkConfig = (cleartext) => `<?xml version="1.0" encoding="utf-8"?>
<!-- Written by apps/mobile/plugins/network-trust.cjs. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="${cleartext}">
    <trust-anchors>
      <certificates src="system" />
      <certificates src="@raw/isrg_root_x1" />
    </trust-anchors>
  </base-config>
</network-security-config>
`;

/** The Android source sets, and whether each may use http. */
const VARIANTS = { main: false, debug: true, debugOptimized: true };

function withNetworkTrust(config) {
  config = withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const sources = path.join(modConfig.modRequest.platformProjectRoot, 'app', 'src');
      for (const [variant, cleartext] of Object.entries(VARIANTS)) {
        const folder = path.join(sources, variant, 'res', 'xml');
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, 'incudo_network_security.xml'), networkConfig(cleartext));
      }
      const raw = path.join(sources, 'main', 'res', 'raw');
      fs.mkdirSync(raw, { recursive: true });
      fs.copyFileSync(CERTIFICATE, path.join(raw, 'isrg_root_x1.pem'));
      return modConfig;
    },
  ]);
  return withAndroidManifest(config, (modConfig) => {
    const application = modConfig.modResults.manifest.application?.[0];
    if (!application) throw new Error('network-trust: the manifest has no <application>');
    application.$['android:networkSecurityConfig'] = '@xml/incudo_network_security';
    return modConfig;
  });
}

module.exports = withNetworkTrust;
module.exports.CERTIFICATE = CERTIFICATE;
module.exports.VARIANTS = VARIANTS;
module.exports.networkConfig = networkConfig;
