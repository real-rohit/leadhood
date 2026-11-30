# Review notes

- Creative calls: each job is one 10 s demo that holds one framing while the UI works,
  4–5 one-line captions at the top (Fraunces 66 px, one gold or brick accent word), and a
  reset in the last 0.6 s back to the exact first frame. Silent by request (page plays muted).
- Measured: `check` passes (ok: true). Loop seam measured on the final files: PSNR of last
  vs first frame 43–46 dB (only encoder noise). Every mp4 is 300 frames, 10.000 s.
- Looked at: beat frames of all six scenes and the six posters. Not checked on a real phone.
- Warnings kept on purpose: `film_silent` (silent by spec); `line_unread` on the reel's last
  0.4 s (that is the loop reset, the same frame the video starts on); a few UI meta labels
  (timestamps, "WhatsApp" under the contact name, "PDF" icon text) are under 44 px by design
  — every line meant to be read is ≥ 44 px.
- 2026-11-12 pass: every drawn stone and room is replaced by real pictures from Stone eXpert's
  catalogue (yard photos of Black Galaxy, Statuario and Venatino White; VentaIQ's AI room photos
  of the same stones; the real Stone eXpert logo). Sales text and photos now name the same stone.
  Looked at beat frames of all six scenes; fixed two wrapped labels and the stock card overflow.
