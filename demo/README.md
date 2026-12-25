# ShiftGuard demo (intentionally vulnerable)

**English** · [Español](README.es.md)

⚠️ **Everything in this folder is insecure on purpose.** It exists to show ShiftGuard detecting,
reporting and gating real findings. Never deploy it. It is excluded from ShiftGuard's own scan
(`scripts/scan-self.mjs`) and contains no real secrets.

| File | What is wrong |
|---|---|
| `app/requirements.txt` | Old Python packages with known CVEs |
| `app/package.json` + lockfile | Old Node packages with known CVEs |
| `Dockerfile` | Runs as root, unpinned base image, no healthcheck, `ADD` from URL |
| `terraform/main.tf` | Public S3 bucket, no encryption, SSH open to the internet, unencrypted EBS |
