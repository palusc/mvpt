# Optimizer (VMAF)


Das Profil **Gemessene Qualität (VMAF)** im Admin-Optimizer stellt pro Film ein Qualitätsziel ein statt einer festen CRF-Rate: Er encodiert ein Sample, misst die tatsächliche Bildqualität mit [libvmaf](https://github.com/Netflix/vmaf) und wählt den CRF, der genau dein Ziel noch erreicht — dann läuft der komplette Film mit diesem Wert.

- **Was es ist:** echte Qualitätsmessung plus AV1/HEVC. Kein neuronaler Codec — „AI-Kompression" von kommerziellen Tools macht genau das.
- **Ziel:** VMAF 95 ≈ visuell nicht vom Original zu unterscheiden; 92/90 spart mehr.
- **Messwerte** (1080p-Referenz auf realistischem Quellmaterial): VMAF 95 bei **68 % kleiner**. Eine CRF-10-Quelle wurde 93,8 % kleiner — je stärker die Quelle schon komprimiert war, desto geringer die Ersparnis.
- **Codec:** x265 (HEVC) — dessen VMAF-Kurve hat echten Verlauf. AV1 spart mehr, aber VMAF ist auf dunklem Material unempfindlich, deshalb ist AV1 opt-in: `OPTIMIZER_VMAF_CODEC=av1`.
- **Sicherheit:** Erreicht ein Film das Ziel nicht (z. B. extrem dunkle Szenen), wird er übersprungen statt unter der gewünschten Qualität gespeichert.
- **Docker:** Debian-ffmpeg hat kein `--enable-libvmaf`; im Container ist das Profil daher ausgeblendet. Auf macOS mit Homebrew-ffmpeg oder einem selbst gebauten ffmpeg ist es verfügbar.
