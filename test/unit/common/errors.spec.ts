import {
  BODY_SAMPLE_LENGTH,
  ConfigValidationError,
  toValidationIssues,
  TransformationError,
  XmlParseError,
} from '../../../src/common/errors/index.js';
import { err, ok } from '../../../src/common/result.js';

describe('error types', () => {
  it('classifies errors with stable codes and retryability', () => {
    expect(new ConfigValidationError([])).toMatchObject({
      code: 'CONFIG_INVALID',
      retryable: false,
    });
    expect(new XmlParseError('x', '')).toMatchObject({ code: 'XML_PARSE_ERROR', retryable: false });
    expect(new TransformationError('x')).toMatchObject({
      code: 'TRANSFORMATION_ERROR',
      retryable: false,
    });
  });

  it('names errors after their class and keeps them instanceof Error', () => {
    const error = new TransformationError('bad shape');
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('TransformationError');
  });

  it('serializes to a structured log object including context', () => {
    const error = new TransformationError('bad shape', [{ path: 'a.b', message: 'required' }], {
      document: 'makes',
    });
    expect(error.toLog()).toEqual({
      name: 'TransformationError',
      code: 'TRANSFORMATION_ERROR',
      message: 'bad shape',
      retryable: false,
      document: 'makes',
      issues: [{ path: 'a.b', message: 'required' }],
    });
  });

  it('keeps only a bounded sample of a malformed body', () => {
    const body = `<html>${'x'.repeat(5_000)}`;
    const error = new XmlParseError('unclosed tag', body, { makeId: 440 });
    expect(error.message).toBe('Malformed XML: unclosed tag');
    expect(error.context).toMatchObject({ makeId: 440, reason: 'unclosed tag' });
    expect(error.context['bodySample']).toBe(body.slice(0, BODY_SAMPLE_LENGTH));
  });

  it('formats config issues one per line', () => {
    const error = new ConfigValidationError([
      { path: 'PORT', message: 'too big' },
      { path: 'LOG_LEVEL', message: 'invalid' },
    ]);
    expect(error.message).toBe('Invalid configuration:\n  - PORT: too big\n  - LOG_LEVEL: invalid');
  });
});

describe('toValidationIssues', () => {
  it('joins paths and labels root-level issues', () => {
    expect(
      toValidationIssues([
        { path: ['Response', 'Results', 0], message: 'expected object' },
        { path: [], message: 'expected object' },
      ]),
    ).toEqual([
      { path: 'Response.Results.0', message: 'expected object' },
      { path: '(root)', message: 'expected object' },
    ]);
  });
});

describe('Result', () => {
  it('wraps values and errors', () => {
    expect(ok(1)).toEqual({ ok: true, value: 1 });
    const failure = new Error('x');
    expect(err(failure)).toEqual({ ok: false, error: failure });
  });
});
