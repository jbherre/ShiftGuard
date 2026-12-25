# Demo de ShiftGuard (vulnerable a propósito)

[English](README.md) · **Español**

⚠️ **Todo lo que hay en esta carpeta es inseguro a propósito.** Existe para mostrar cómo ShiftGuard detecta,
reporta y bloquea hallazgos reales. Nunca lo despliegues. Está excluido del escaneo del propio ShiftGuard
(`scripts/scan-self.mjs`) y no contiene secretos reales.

| Archivo | Qué está mal |
|---|---|
| `app/requirements.txt` | Paquetes de Python antiguos con CVE conocidos |
| `app/package.json` + lockfile | Paquetes de Node antiguos con CVE conocidos |
| `Dockerfile` | Corre como root, imagen base sin versión fijada, sin healthcheck, `ADD` desde una URL |
| `terraform/main.tf` | Bucket S3 público, sin cifrado, SSH abierto a internet, EBS sin cifrar |
