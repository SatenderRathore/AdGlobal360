import { XmlParseError } from '../../../../src/common/errors/index.js';
import { parseXml } from '../../../../src/vehicles/domain/index.js';
import {
  makeRecord,
  makesXml,
  vehicleTypeRecord,
  vehicleTypesXml,
} from '../../../helpers/nhtsa-fixtures.js';
import { catchError } from '../../../helpers/catch-error.js';

const parseError = (xml: string, context?: Record<string, unknown>) =>
  catchError(() => parseXml(xml, context), XmlParseError);

describe('parseXml', () => {
  it('converts XML to plain JSON, ignoring attributes and keeping every value a string', () => {
    expect(parseXml(makesXml([makeRecord(11968, '818')]))).toEqual({
      Response: {
        Count: '1',
        Message: 'Response returned successfully',
        Results: { AllVehicleMakes: [{ Make_ID: '11968', Make_Name: '818' }] },
      },
    });
  });

  it('keeps a single list element as a one-item array (the array-collapse trap)', () => {
    const json = parseXml(vehicleTypesXml('Make ID: 12858', [vehicleTypeRecord(6, 'Trailer')])) as {
      Response: { Results: { VehicleTypesForMakeIds: unknown } };
    };
    expect(json.Response.Results.VehicleTypesForMakeIds).toEqual([
      { VehicleTypeId: '6', VehicleTypeName: 'Trailer' },
    ]);
  });

  it('does not force arrays outside the declared list paths', () => {
    expect(parseXml('<Response><Count>1</Count></Response>')).toEqual({ Response: { Count: '1' } });
  });

  it('parses an empty <Results /> as an empty string', () => {
    expect(parseXml(makesXml([]))).toMatchObject({ Response: { Results: '' } });
  });

  it('decodes entities and trims values', () => {
    expect(parseXml('<Response><Name>  3&amp;1 ENTERPRISES  </Name></Response>')).toEqual({
      Response: { Name: '3&1 ENTERPRISES' },
    });
  });

  it('accepts an XML declaration', () => {
    expect(parseXml('<?xml version="1.0" encoding="utf-8"?><Response><A>x</A></Response>')).toEqual(
      {
        Response: { A: 'x' },
      },
    );
  });

  it.each([
    ['empty', ''],
    ['whitespace only', '   \n  '],
  ])('rejects an %s document', (_label, xml) => {
    expect(parseError(xml).message).toBe('Malformed XML: document is empty');
  });

  it.each([
    [
      'truncated',
      '<Response><Count>2</Count><Results><VehicleTypesForMakeIds><VehicleTypeId>2</Vehic',
    ],
    ['plain text', 'Service Unavailable'],
    ['an HTML error page', '<html><body><h1>502 Bad Gateway</h1><hr></body></html>'],
    ['multiple roots', '<Response></Response><Response></Response>'],
    ['mismatched tags', '<Response><Count>1</Total></Response>'],
  ])('rejects a %s body', (_label, xml) => {
    const error = parseError(xml);
    expect(error.message).toMatch(/^Malformed XML: /);
    expect(error.message).not.toMatch(/Malformed XML: \w*Error:/);
  });

  it('refuses DOCTYPE declarations (entity-expansion attacks)', () => {
    const billionLaughs =
      '<?xml version="1.0"?><!DOCTYPE r [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;">]><r>&b;&b;&b;</r>';
    expect(parseError(billionLaughs).message).toBe(
      'Malformed XML: DOCTYPE declarations are not allowed',
    );
  });

  it('attaches context and a bounded body sample to the error', () => {
    const error = parseError('<Response><Unclosed>', { document: 'vehicleTypes', makeId: 440 });
    expect(error.context).toMatchObject({
      document: 'vehicleTypes',
      makeId: 440,
      bodySample: '<Response><Unclosed>',
    });
  });
});
