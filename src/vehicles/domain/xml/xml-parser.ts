import { XMLParser } from 'fast-xml-parser';
import { XmlParseError } from '../../../common/errors/index.js';

/**
 * vPIC list elements. A generic XML→JSON conversion turns a *single* child into an object
 * instead of a one-item array (observed for makes with exactly one vehicle type); declaring the
 * list paths up front removes that ambiguity at the source.
 */
export const LIST_ELEMENT_PATHS: ReadonlySet<string> = new Set([
  'Response.Results.AllVehicleMakes',
  'Response.Results.VehicleTypesForMakeIds',
]);

const parser = new XMLParser({
  ignoreAttributes: true,
  ignoreDeclaration: true,
  ignorePiTags: true,
  // Keep every value a string: a make is literally named "818", and type inference would turn
  // it into a number. The schemas convert ids explicitly instead.
  parseTagValue: false,
  trimValues: true,
  processEntities: true, // "3&amp;1 ENTERPRISES" -> "3&1 ENTERPRISES"
  htmlEntities: false,
  jPath: true,
  isArray: (_tagName, jPath) => typeof jPath === 'string' && LIST_ELEMENT_PATHS.has(jPath),
});

/** vPIC never sends a DOCTYPE; refusing one removes entity-expansion attacks ("billion laughs"). */
const DOCTYPE = /<!DOCTYPE/i;

/**
 * Step 1 of the transformation: generic XML → JSON. Well-formedness is validated before
 * conversion, so a truncated body fails loudly instead of yielding a partial object.
 *
 * @throws XmlParseError for empty, malformed or DOCTYPE-carrying documents.
 */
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
