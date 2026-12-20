import {
  type ASTVisitor,
  GraphQLError,
  Kind,
  type SelectionSetNode,
  type ValidationContext,
  type ValidationRule,
} from 'graphql';

/** The API's schema is 4 levels deep (makes → items → vehicleTypes → typeId); this leaves headroom. */
export const MAX_QUERY_DEPTH = 5;
/** Introspection is recursive by design (`ofType` chains), so it gets its own, larger budget. */
export const MAX_INTROSPECTION_DEPTH = 20;

/**
 * Validation rule rejecting operations nested deeper than `maxDepth` fields, before any resolver
 * runs. Fragments are followed (and cycles tolerated: another rule reports them).
 */
export function depthLimitRule(
  maxDepth: number = MAX_QUERY_DEPTH,
  maxIntrospectionDepth: number = MAX_INTROSPECTION_DEPTH,
): ValidationRule {
  return (context: ValidationContext): ASTVisitor => ({
    OperationDefinition(operation) {
      const exceeded = findViolation(
        context,
        operation.selectionSet,
        0,
        maxDepth,
        maxIntrospectionDepth,
        new Set(),
      );
      if (exceeded !== null) {
        context.reportError(
          new GraphQLError(
            `Query is too deep: depth ${exceeded.depth} exceeds the maximum of ${exceeded.limit}`,
            { nodes: [operation], extensions: { code: 'GRAPHQL_VALIDATION_FAILED' } },
          ),
        );
      }
    },
  });
}

interface Violation {
  readonly depth: number;
  readonly limit: number;
}

function findViolation(
  context: ValidationContext,
  selectionSet: SelectionSetNode,
  depth: number,
  limit: number,
  introspectionLimit: number,
  visiting: ReadonlySet<string>,
): Violation | null {
  for (const selection of selectionSet.selections) {
    switch (selection.kind) {
      case Kind.FIELD: {
        const fieldDepth = depth + 1;
        const fieldLimit = selection.name.value.startsWith('__') ? introspectionLimit : limit;
        if (fieldDepth > fieldLimit) return { depth: fieldDepth, limit: fieldLimit };
        if (selection.selectionSet !== undefined) {
          const nested = findViolation(
            context,
            selection.selectionSet,
            fieldDepth,
            fieldLimit,
            introspectionLimit,
            visiting,
          );
          if (nested !== null) return nested;
        }
        break;
      }
      case Kind.INLINE_FRAGMENT: {
        const nested = findViolation(
          context,
          selection.selectionSet,
          depth,
          limit,
          introspectionLimit,
          visiting,
        );
        if (nested !== null) return nested;
        break;
      }
      case Kind.FRAGMENT_SPREAD: {
        const name = selection.name.value;
        const fragment = context.getFragment(name);
        if (fragment == null || visiting.has(name)) break;
        const nested = findViolation(
          context,
          fragment.selectionSet,
          depth,
          limit,
          introspectionLimit,
          new Set([...visiting, name]),
        );
        if (nested !== null) return nested;
        break;
      }
    }
  }
  return null;
}
