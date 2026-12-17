import { TransformationError, XmlParseError } from '../../../../src/common/errors/index.js';
import { parseMakesXml } from '../../../../src/vehicles/domain/index.js';
import { catchError } from '../../../helpers/catch-error.js';
import { makeRecord, makesXml } from '../../../helpers/nhtsa-fixtures.js';

const transformationError = (xml: string) =>
  catchError(() => parseMakesXml(xml), TransformationError);

describe('parseMakesXml', () => {
  it('maps records to makes with numeric ids, in source order', () => {
    const { items, rejected } = parseMakesXml(
      makesXml([makeRecord(12858, '#1 ALPINE CUSTOMS'), makeRecord(440, 'ASTON MARTIN')]),
    );
    expect(items).toEqual([
      { makeId: 12858, makeName: '#1 ALPINE CUSTOMS' },
      { makeId: 440, makeName: 'ASTON MARTIN' },
    ]);
    expect(rejected).toEqual([]);
  });

  it('keeps a numeric-looking name as a string', () => {
    expect(parseMakesXml(makesXml([makeRecord(11968, '818')])).items).toEqual([
      { makeId: 11968, makeName: '818' },
    ]);
  });

  it('decodes entities and trims names', () => {
    const { items } = parseMakesXml(
      makesXml([makeRecord(8792, '3&amp;1 ENTERPRISES, LLC'), makeRecord(90002, 'ALL CUSTOM ')]),
    );
    expect(items.map((m) => m.makeName)).toEqual(['3&1 ENTERPRISES, LLC', 'ALL CUSTOM']);
  });

  it('returns a one-item list for a single make', () => {
    expect(parseMakesXml(makesXml([makeRecord(440, 'ASTON MARTIN')])).items).toHaveLength(1);
  });

  it('returns no makes for an empty result', () => {
    expect(parseMakesXml(makesXml([]))).toEqual({ items: [], rejected: [] });
  });

  it('ignores extra fields on a record (tolerant reader)', () => {
    const record =
      '<AllVehicleMakes><Make_ID>440</Make_ID><Make_Name>ASTON MARTIN</Make_Name><Country>UK</Country></AllVehicleMakes>';
    expect(parseMakesXml(makesXml([record])).items).toEqual([
      { makeId: 440, makeName: 'ASTON MARTIN' },
    ]);
  });

  describe('invalid records are skipped, not fatal', () => {
    it.each([
      ['a non-numeric id', makeRecord('abc', 'X'), 'Make_ID', 'must be a positive integer'],
      ['a zero id', makeRecord('0', 'X'), 'Make_ID', 'must be a positive integer'],
      ['a negative id', makeRecord('-5', 'X'), 'Make_ID', 'must be a positive integer'],
      ['an id beyond 32 bits', makeRecord('3000000000', 'X'), 'Make_ID', 'exceeds 32-bit range'],
      ['a blank name', makeRecord(1, '   '), 'Make_Name', 'must not be empty'],
      [
        'a missing name',
        '<AllVehicleMakes><Make_ID>1</Make_ID></AllVehicleMakes>',
        'Make_Name',
        'is required',
      ],
      [
        'a nested name',
        '<AllVehicleMakes><Make_ID>1</Make_ID><Make_Name><B>x</B></Make_Name></AllVehicleMakes>',
        'Make_Name',
        'is required',
      ],
    ])('rejects a record with %s', (_label, bad, path, message) => {
      const { items, rejected } = parseMakesXml(makesXml([makeRecord(440, 'ASTON MARTIN'), bad]));
      expect(items).toEqual([{ makeId: 440, makeName: 'ASTON MARTIN' }]);
      expect(rejected).toEqual([{ index: 1, reason: 'invalid', issues: [{ path, message }] }]);
    });

    it('rejects an empty record element', () => {
      const { rejected } = parseMakesXml(makesXml(['<AllVehicleMakes />']));
      expect(rejected).toMatchObject([{ index: 0, reason: 'invalid' }]);
    });
  });

  it('drops duplicate make ids, keeping the first', () => {
    const { items, rejected } = parseMakesXml(
      makesXml([makeRecord(440, 'ASTON MARTIN'), makeRecord(440, 'ASTON MARTIN LAGONDA')]),
    );
    expect(items).toEqual([{ makeId: 440, makeName: 'ASTON MARTIN' }]);
    expect(rejected).toEqual([
      {
        index: 1,
        reason: 'duplicate',
        issues: [{ path: '(record)', message: 'duplicate key 440' }],
      },
    ]);
  });

  describe('document-level failures', () => {
    it('fails when the record count differs from the Count header (truncation)', () => {
      const error = transformationError(makesXml([makeRecord(440, 'ASTON MARTIN')], 2));
      expect(error.message).toBe('Record count mismatch in makes document: header says 2, found 1');
      expect(error.context).toMatchObject({ document: 'makes', declaredCount: 2, actualCount: 1 });
    });

    it('fails when the Response root is missing', () => {
      const error = transformationError('<Error><Message>Server busy</Message></Error>');
      expect(error.message).toBe('Unexpected makes document structure');
      expect(error.issues.map((i) => i.path)).toContain('Response');
    });

    it('fails loudly when the record element was renamed upstream', () => {
      const error = transformationError(
        '<Response><Count>1</Count><Results><Make><Make_ID>1</Make_ID></Make></Results></Response>',
      );
      expect(error.issues.some((i) => i.path.startsWith('Response.Results'))).toBe(true);
    });

    it('fails when the Count header is missing or not a number', () => {
      expect(transformationError('<Response><Results /></Response>').issues).toContainEqual({
        path: 'Response.Count',
        message: 'is required',
      });
      expect(
        transformationError('<Response><Count>many</Count><Results /></Response>').issues,
      ).toContainEqual({
        path: 'Response.Count',
        message: 'must be a non-negative integer',
      });
    });

    it('propagates malformed XML as XmlParseError with the document name', () => {
      const error = catchError(() => parseMakesXml('<Response><Count>'), XmlParseError);
      expect(error.context).toMatchObject({ document: 'makes' });
    });
  });
});
