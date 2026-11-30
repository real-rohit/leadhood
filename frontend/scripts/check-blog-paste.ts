/* G10.3: npm run test:paste — what pasting from Google Docs and Word leaves in a post. */
import assert from 'node:assert/strict';
import { cleanPastedHtml } from '../src/lib/blog-paste';

const docs =
  '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1234"><h2 dir="ltr" style="line-height:1.38"><span style="font-size:16pt;font-family:Arial;color:#000">Granite care</span></h2><p dir="ltr"><span style="font-weight:700">Seal</span><span style="font-weight:400"> it every </span><span style="font-style:italic">year</span>.</p></b>';
assert.equal(cleanPastedHtml(docs), '<h2>Granite care</h2><p><strong>Seal</strong> it every <em>year</em>.</p>');

const word =
  '<!--[if gte mso 9]><xml><w:WordDocument></w:WordDocument></xml><![endif]--><style>p.MsoNormal{margin:0}</style><p class="MsoNormal">Hello<o:p></o:p></p><p class="MsoListParagraph">·&nbsp;&nbsp;&nbsp; First point<o:p></o:p></p><table class="MsoTable" border="1" cellpadding="0"><tr><td width="200" valign="top" colspan="2"><p class="MsoNormal">Cell</p></td></tr></table>';
assert.equal(
  cleanPastedHtml(word),
  '<p>Hello</p><p>First point</p><table><tr><td colspan="2"><p>Cell</p></td></tr></table>',
);

const web = '<p style="color:red">See <a href="https://x.test" class="btn" style="x">this</a> <img src="https://x.test/a.jpg" alt="A" width="300"></p>';
assert.equal(cleanPastedHtml(web), '<p>See <a href="https://x.test">this</a> <img src="https://x.test/a.jpg" alt="A"></p>');

console.log('blog paste: 3 checks passed');
