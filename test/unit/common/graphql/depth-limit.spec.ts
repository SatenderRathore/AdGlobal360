import { buildSchema, parse, validate } from 'graphql';
import { depthLimitRule } from '../../../../src/common/graphql/depth-limit.js';

const schema = buildSchema(`
  type Leaf { id: Int }
  type Node { leaf: Leaf, next: Node, id: Int }
  type Query { node: Node }
`);

const errorsFor = (query: string, max = 3, introspection = 6) =>
  validate(schema, parse(query), [depthLimitRule(max, introspection)]).map((e) => e.message);

describe('depthLimitRule', () => {
  it('allows queries up to the limit', () => {
    expect(errorsFor('{ node { next { id } } }')).toEqual([]);
  });

  it('rejects deeper queries once, with the real depth', () => {
    expect(errorsFor('{ node { next { next { id } } } }')).toEqual([
      'Query is too deep: depth 4 exceeds the maximum of 3',
    ]);
  });

  it('counts fields inside inline fragments at their own level', () => {
    expect(
      errorsFor('{ node { ... on Node { next { ... on Node { next { id } } } } } }'),
    ).toHaveLength(1);
    expect(errorsFor('{ node { ... on Node { id } } }')).toEqual([]);
  });

  it('follows fragment spreads', () => {
    const deep = `{ node { ...A } } fragment A on Node { next { ...B } } fragment B on Node { next { id } }`;
    expect(errorsFor(deep)).toHaveLength(1);
    expect(errorsFor(`{ node { ...A } } fragment A on Node { id }`)).toEqual([]);
  });

  it('ignores unknown fragments and survives fragment cycles', () => {
    expect(errorsFor('{ node { ...Missing } }').every((m) => !m.includes('too deep'))).toBe(true);
    const cyclic = `{ node { ...A } } fragment A on Node { next { ...B } } fragment B on Node { id ...A }`;
    expect(errorsFor(cyclic, 50).every((m) => !m.includes('too deep'))).toBe(true);
  });

  it('gives introspection its own, larger budget', () => {
    expect(errorsFor('{ __schema { types { fields { name } } } }')).toEqual([]);
    const tooDeep = `{ __type(name: "Node") { ${'ofType { '.repeat(7)} name ${'}'.repeat(7)} } }`;
    expect(errorsFor(tooDeep)).toEqual(['Query is too deep: depth 7 exceeds the maximum of 6']);
  });

  it('uses the defaults when called without arguments', () => {
    const rule = depthLimitRule();
    const query = '{ node { next { next { next { next { id } } } } } }';
    expect(validate(schema, parse(query), [rule])[0]?.message).toContain('maximum of 5');
  });
});
