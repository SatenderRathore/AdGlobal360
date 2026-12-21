import { XMLParser } from 'fast-xml-parser';
import { XmlParseError } from '../../../common/errors/index.js';

export const LIST_ELEMENT_PATHS: ReadonlySet<string> = new Set([
  'Response.Results.AllVehicleMakes',
  'Response.Results.VehicleTypesForMakeIds',
]);

const parser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  parseTagValue: false,
  trimValues: true,
  processEntities: true,
  htmlEntities: false,
  jPath: true,
  isArray: (_tagName, jPath) => typeof jPath === 'string' && LIST_ELEMENT_PATHS.has(jPath),
});

const DOCTYPE = /<!DOCTYPE/i;

export function parseXml(xml: string, context: Readonly<Record<string, unknown>> = {}): unknown {
  if (xml.trim() === '') {
    throw new XmlParseError('document is empty', xml, context);
  }
  if (DOCTYPE.test(xml)) {
    throw new XmlParseError('DOCTYPE declarations are not allowed', xml, context);
  }
  try {
    return parser.parse(xml, true);
  } catch (error) {
    throw new XmlParseError(String(error).replace(/^\w*Error: /, ''), xml, context);
  }
}
