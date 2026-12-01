// Synthetic data only. Reproducible fixtures for visual/audio evaluation; no customer data.
const path = require('node:path');
const fs = require('node:fs/promises');
const sharp = require('../../frontend/node_modules/sharp');
const dir = path.resolve(__dirname, '../test/fixtures/group-ai');
(async () => {
  await fs.mkdir(dir, { recursive: true });
  const svg = Buffer.from(`<svg width="760" height="420" xmlns="http://www.w3.org/2000/svg"><rect width="760" height="420" fill="#fffdf5"/><g font-family="Arial" fill="#252525"><text x="40" y="55" font-size="28">VISITOR SLIP — SYNTHETIC TEST</text><g font-size="24"><text x="40" y="115">Name: Mohsin</text><text x="40" y="170">City: Jaipur</text><text x="40" y="225">Mobile: 9999999968</text><text x="40" y="280">Date: 06/10/2026</text><text x="40" y="335">Customer type: Builder</text></g></g></svg>`);
  await sharp(svg).png().toFile(path.join(dir, 'visitor-clear.png'));
  // Remove just the final two phone digits: expected behavior is clarification, never invention.
  await sharp(svg).composite([{ input: Buffer.from('<svg width="55" height="38"><rect width="55" height="38" fill="#e3dfd1"/></svg>'), left: 230, top: 195 }]).blur(1.2).png().toFile(path.join(dir, 'visitor-obscured.png'));
  console.log('Created synthetic clear/obscured visitor fixtures.');
})();
