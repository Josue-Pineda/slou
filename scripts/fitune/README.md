# Cuadre Fitune ↔ Slou

1. En Fitune, en cada reporte (Detalles de contacto, Membresías y packs, Últimas asistencias) elige **12 meses anteriores** y descarga el CSV. Guárdalos como `contactos.csv`, `paquetes.csv` y `asistencias.csv` en una carpeta fuera del repo (traen datos personales).
2. Súbelos en Seguimiento → Importar de Fitune.
3. Verifica:

```
node scripts/fitune/parse.mjs "$PWD" <carpeta>
zsh scripts/fitune/dump.sh --remote <carpeta-db>
python3 -I scripts/fitune/integrity.py <carpeta> <carpeta-db>
```

Diferencias conocidas y esperadas: el contador "Attended" de Fitune difiere de su propio reporte de asistencias en algunas clientas, y dos cuentas que comparten teléfono guardan el teléfono solo en una.
