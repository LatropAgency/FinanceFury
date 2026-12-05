# TLS roots for Russian market data APIs

`iss.moex.com` and `cbr.ru` use certificates issued under **Russian Trusted CA** (Ministry of Digital Development). That root is not in Mozilla `certifi`, so httpx would fail with `CERTIFICATE_VERIFY_FAILED: self-signed certificate in certificate chain`.

Official PEMs (also linked from [gosuslugi.ru/crt](https://www.gosuslugi.ru/crt)):

- `russian_trusted_root_ca_pem.crt` — [gu-st.ru](https://gu-st.ru/content/lending/russian_trusted_root_ca_pem.crt)
- `russian_trusted_sub_ca_pem.crt` — [gu-st.ru](https://gu-st.ru/content/lending/russian_trusted_sub_ca_pem.crt)

`app.services.http_tls.httpx_verify()` loads certifi plus these files for MOEX, CBR, and OKX clients.

Override with `HTTP_CA_BUNDLE` when you need a custom PEM (e.g. corporate proxy).