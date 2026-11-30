import { IsOptional, IsString } from 'class-validator';
import { definedOnly, stripUnsetDtoFields } from './defined-only.util.js';

class Inner {
  @IsOptional() @IsString() a?: string;
  @IsOptional() @IsString() b?: string;
}
class Outer {
  @IsOptional() @IsString() type?: string;
  @IsOptional() @IsString() name?: string;
  inner?: Inner;
  list?: Inner[];
}

describe('definedOnly / stripUnsetDtoFields', () => {
  it('drops keys set to undefined', () => {
    expect(definedOnly({ a: 1, b: undefined, c: null })).toEqual({ a: 1, c: null });
    expect(definedOnly(undefined)).toEqual({});
  });

  it('removes unset fields from DTO instances, nested ones too, and keeps plain JSON as is', () => {
    const o = Object.assign(new Outer(), { name: 'x', inner: Object.assign(new Inner(), { a: '1' }), list: [Object.assign(new Inner(), { b: '2' })] });
    stripUnsetDtoFields(o);
    expect(Object.keys(o).sort()).toEqual(['inner', 'list', 'name']);
    expect(Object.keys(o.inner!)).toEqual(['a']);
    expect(Object.keys(o.list![0])).toEqual(['b']);
    expect({ ...{ type: 'make_packing_list', name: 'old' }, ...o }.type).toBe('make_packing_list');
  });
});
