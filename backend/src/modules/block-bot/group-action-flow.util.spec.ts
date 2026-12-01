import {
  buildFormPayload,
  describeFormFields,
  formSummaryText,
  isCancelText,
  isConfirmText,
  isUndoText,
  MEDIA_LABEL,
  matchOption,
  oneLine,
  questionText,
  shortQuestionText,
  tidyOptions,
  tidyThicknessOptions,
  type FormFieldDef,
} from './group-action-flow.util.js';

const FORM: FormFieldDef[] = [
  { key: 'gadi_kab_aayi', label: 'Gadi Kab aayi', type: 'date' },
  { key: 'gaadi_no', label: 'Gaadi No', type: 'text' },
  { key: 'quality', label: 'Quality', type: 'select', options: ['Alaska Pink', 'Alaska Gold', 'Azul White'] },
  { key: 'total_blocks', label: 'Total Blocks', type: 'number', required: true },
  { key: 'blocks_ki_jaankari', label: 'Blocks ki Jaankari ', type: 'subform', referenceFormId: 'x', repeatFromField: 'total_blocks' },
];
const CHILD: FormFieldDef[] = [
  { key: 'block_number', label: 'Block Number', type: 'text', required: true },
  { key: 'length', label: 'Length', type: 'number', required: true },
  { key: 'height', label: 'Height', type: 'number', required: true },
  { key: 'width', label: 'Width', type: 'number', required: true },
];

describe('group action replies', () => {
  it('recognises confirm, cancel and undo', () => {
    for (const t of ['✅', 'ok', 'Haan', 'theek hai', '👍 save']) expect(isConfirmText(t)).toBe(true);
    expect(isConfirmText('ok but block 2 ka size galat hai, 110 x 60 x 40')).toBe(false);
    for (const t of ['Shi h save kro', 'sahi hai save kar do', 'sab theek hai, kar do', 'ok save', 'haan bhai save karo', 'Done 👍', 'bilkul sahi'])
      expect(isConfirmText(t)).toBe(true);
    for (const t of ['shi h but price 470', 'nahi save mat karo', 'save karo par thickness 16 mm', 'galat hai', 'hai', 'bhai', 'Statuario Venato', 'price 470 kar do'])
      expect(isConfirmText(t)).toBe(false);
    for (const t of ['❌', 'cancel', 'Rad']) expect(isCancelText(t)).toBe(true);
    expect(isUndoText('Undo')).toBe(true);
  });
  it('matches option names with small typos', () => {
    expect(matchOption('alaska pink', ['Alaska Pink', 'Alaska Gold'])).toBe('Alaska Pink');
    expect(matchOption('ALASKA PINC', ['Alaska Pink', 'Alaska Gold'])).toBe('Alaska Pink');
    expect(matchOption('Statuario', ['Alaska Pink', 'Alaska Gold'])).toBeNull();
  });
  it('does not treat a leading approval emoji as permission to ignore a correction or refusal', () => {
    for (const text of ['✅ price 470 kar do', '👍 nahi save karo', '✅ but city Ajmer', '👍 मत सेव करो', '✅ save mat karo']) {
      expect(isConfirmText(text)).toBe(false);
    }
    expect(isConfirmText('👍 save')).toBe(true);
    expect(isConfirmText('✅')).toBe(true);
  });
  it('understands explicit Hindi transcription confirmations while rejecting Hindi corrections', () => {
    for (const text of ['हाँ', 'हां सेव करो', 'हाँ सेव करो', 'ठीक है', 'सेव कर दो']) expect(isConfirmText(text)).toBe(true);
    for (const text of ['नहीं सेव करो', 'हाँ पर शहर अजमेर', 'सेव मत करो']) expect(isConfirmText(text)).toBe(false);
  });
});

describe('form payload', () => {
  it('builds the payload, sets the block count from rows, and lists what is missing', () => {
    const r = buildFormPayload(
      FORM,
      CHILD,
      { gadi_kab_aayi: '2026-08-07', gaadi_no: 'RJ42GC144', quality: 'alaska pink' },
      [
        { block_number: '8/2332', length: 114, height: 80, width: 75 },
        { block_number: '8/2333', length: '108', height: 66 },
      ],
    );
    expect(r.payload).toEqual({
      gadi_kab_aayi: '2026-08-07',
      gaadi_no: 'RJ42GC144',
      quality: 'Alaska Pink',
      total_blocks: 2,
      blocks_ki_jaankari: [
        { block_number: '8/2332', length: 114, height: 80, width: 75 },
        { block_number: '8/2333', length: 108, height: 66 },
      ],
    });
    expect(r.missing).toEqual(['Block 2: Width']);
  });
  it('asks for required answers and reports options it could not match', () => {
    const r = buildFormPayload(FORM, CHILD, { quality: 'Statuario', gadi_kab_aayi: '7/8/26' }, []);
    expect(r.missing).toEqual(['Total Blocks']);
    expect(r.unmatched).toEqual([{ label: 'Quality', value: 'Statuario', options: ['Alaska Pink', 'Alaska Gold', 'Azul White'] }]);
    expect(r.payload.gadi_kab_aayi).toBeUndefined(); // not a YYYY-MM-DD date
    expect(questionText('Mohsin', r.missing, r.unmatched)).toContain('Mohsin, please tell me:\n• Total Blocks?');
  });
  it('writes a readable summary', () => {
    const { payload } = buildFormPayload(FORM, CHILD, { total_blocks: 1, quality: 'Alaska Gold' }, [{ block_number: 'A1', length: 1, height: 2, width: 3 }]);
    expect(formSummaryText('BLOCK ARRIVAL FORM', FORM, CHILD, payload)).toBe(
      '📝 *BLOCK ARRIVAL FORM* — this will be saved:\n• Quality: Alaska Gold\n• Total Blocks: 1\n  1. Block Number A1, Length 1, Height 2, Width 3',
    );
  });
});

describe('question options', () => {
  it('tidies thickness and duplicate options', () => {
    expect(tidyThicknessOptions(['12', '12cm', '16', '16 mm', '17', '18', '18mm', 'x'])).toEqual(['12 mm', '16 mm', '17 mm', '18 mm', '12 cm']);
    expect(tidyOptions(['Cutter Size', 'Gangsaw', 'tile', 'Tiles', 'marble'])).toEqual(['Cutter Size', 'Gangsaw', 'tile', 'marble']);
  });
});

describe('item lists (repeating groups)', () => {
  const INVOICE: FormFieldDef[] = [
    { key: 'invoice_no', label: 'Invoice No.', type: 'text', required: true },
    {
      key: 'goods',
      label: 'Goods / Items',
      type: 'group',
      required: true,
      fields: [
        { key: 'description', label: 'Description of Goods', type: 'text', required: true },
        { key: 'quantity_billed', label: 'Quantity Billed', type: 'number', required: true },
        { key: 'rate', label: 'Rate', type: 'number', required: true },
      ],
    },
    { key: 'invoice_total', label: 'Invoice Total', type: 'number', required: true },
  ];
  it('shows the item fields to the AI', () => {
    expect(describeFormFields(INVOICE)).toContain('goods: "Goods / Items" (LIST');
    expect(describeFormFields(INVOICE)).toContain('quantity_billed: "Quantity Billed" (number, required)');
  });
  it('fills one row per item and asks per item for gaps', () => {
    const r = buildFormPayload(INVOICE, null, {
      invoice_no: 'JC/926/2026-27',
      goods: JSON.stringify([
        { description: 'Fibre glass CSM', quantity_billed: '280.00', rate: '130' },
        { description: 'Epoxy resin', quantity_billed: 24 },
      ]),
      invoice_total: '66,764.00',
    }, []);
    expect(r.payload.goods).toEqual([
      { description: 'Fibre glass CSM', quantity_billed: 280, rate: 130 },
      { description: 'Epoxy resin', quantity_billed: 24 },
    ]);
    expect(r.payload.invoice_total).toBe(66764);
    expect(r.missing).toEqual(['Item 2: Rate']);
    expect(formSummaryText('Invoice', INVOICE, null, r.payload, '🧾 Ye samjha:')).toBe(
      '🧾 Ye samjha:\n• Invoice No.: JC/926/2026-27\n• Goods / Items:\n  1. Description of Goods Fibre glass CSM, Quantity Billed 280, Rate 130\n  2. Description of Goods Epoxy resin, Quantity Billed 24\n• Invoice Total: 66764',
    );
  });
  it('asks for the list when it is empty', () => {
    expect(buildFormPayload(INVOICE, null, { invoice_no: 'A1', invoice_total: 5 }, []).missing).toEqual(['Goods / Items']);
  });
});

describe('phone fields', () => {
  const F: FormFieldDef[] = [{ key: 'new_field', label: 'Customer Phone number ', type: 'phone' }];
  it('keeps a valid number in the form format and drops a wrong one', () => {
    expect(buildFormPayload(F, null, { new_field: '9195753575' }, []).payload.new_field).toBe('9195753575');
    expect(buildFormPayload(F, null, { new_field: '+91 98290-12345' }, []).payload.new_field).toBe('9829012345');
    expect(buildFormPayload(F, null, { new_field: '91957535' }, []).payload.new_field).toBeUndefined();
  });
});

describe('short group messages', () => {
  it('names only the missing field, on one line, without options', () => {
    expect(shortQuestionText('Rahul', 'EMG 2641', ['Thickness'])).toBe('Rahul, please send the thickness for EMG 2641');
    expect(shortQuestionText('Rahul', 'EMG 2641', ['Thickness', 'Slab type', 'MRP'])).toBe(
      'Rahul, please send the thickness, slab type and MRP for EMG 2641',
    );
    expect(shortQuestionText('Rahul', 'EMG 2641', ['Thickness', MEDIA_LABEL])).toBe(
      'Rahul, please send the thickness and photo/video for EMG 2641',
    );
    expect(shortQuestionText('Rahul', 'EMG 2641', [MEDIA_LABEL])).toBe('Rahul, please send the photo/video for EMG 2641');
    expect(shortQuestionText('', 'EMG 2641', ['Thickness'])).toBe('please send the thickness for EMG 2641');
    // Forms: no subject, the field label reads as plain words.
    expect(shortQuestionText('Chandni', '', ['Customer Phone number'])).toBe('Chandni, please send the customer phone number');
  });
  it('asks for all details when only a photo came', () => {
    expect(shortQuestionText('Rahul', 'this photo', ['Stone ka naam', 'Thickness'], [], true)).toBe('Rahul, please send the details for this photo');
    expect(shortQuestionText('Rahul', 'this post', ['Stone ka naam', MEDIA_LABEL], [], true)).toBe(
      'Rahul, please send the details and photo/video for this post',
    );
  });
  it('reports a value not in the list without listing the options', () => {
    const q = shortQuestionText('Rahul', 'EMG 2641', [], [{ label: 'Slab type', value: 'gangsa', options: ['Gangsaw', 'Cutter'] } as any]);
    expect(q).toBe('Rahul, slab type "gangsa" for EMG 2641 is not in the list, send the correct one');
    expect(q).not.toContain('Gangsaw');
  });
  it('puts an error reason on one line', () => {
    expect(oneLine('EasyStone: lot already exists.\n  Try again  ')).toBe('EasyStone: lot already exists. Try again');
    expect(oneLine('Bad slab size.')).toBe('Bad slab size');
  });
});
