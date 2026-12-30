# The certificate the phone app brings

`isrg-root-x1.pem` is ISRG Root X1, Let's Encrypt's public root certificate (valid until 2035-06-04), copied from the CA
bundle Git ships. SHA-256 fingerprint:

`96:BC:EC:06:26:49:76:F3:74:60:77:9A:CF:28:C5:A7:CF:E8:A3:C0:AA:E1:1A:8F:FC:EE:05:C0:BD:DF:08:C6`

Android trusts it by itself since 7.1.1. Android 7.0, the oldest the app supports, does not, and
`raw.githubusercontent.com` presents a certificate that ends in it, so no content could be downloaded there.
`plugins/network-trust.cjs` adds it beside the system's own certificates.
