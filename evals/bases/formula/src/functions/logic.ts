import { error, isError, toBoolean, type Grid, type Scalar } from '../values.ts';
import { define } from './types.ts';

const any = (name: string) => ({ name, kind: 'any' as const });
const never = () => error('#VALUE!'); // These are lazy, so `run` is never called.

const overBooleans = (work: (values: boolean[]) => boolean) => (...grids: Grid[]): Scalar => {
  const values = grids.flat(2).filter((cell) => cell !== null).map(toBoolean);
  return values.find(isError) ?? work(values as boolean[]);
};

export const LOGIC = [
  define({
    name: 'IF', group: 'Logic', about: 'One value if something is true, and another if not. Only the one that is needed is worked out.', example: 'IF(A1 > 10, "many", "few")',
    parameters: [{ name: 'test', kind: 'boolean' }, any('then'), { ...any('else'), optional: true }], returns: 'any', run: never,
    lazy: ([test, then, otherwise]) => {
      const result = toBoolean(test!());
      if (isError(result)) return result;
      return result ? then!() : otherwise ? otherwise() : false;
    },
  }),
  define({
    name: 'IFERROR', group: 'Logic', about: 'The first value, or the second if the first is an error.', example: 'IFERROR(A1 / B1, 0)',
    parameters: [any('value'), any('otherwise')], returns: 'any', run: never,
    lazy: ([value, otherwise]) => {
      const result = value!();
      return isError(result) ? otherwise!() : result;
    },
  }),
  define({ name: 'ISERROR', group: 'Logic', about: 'If a value is an error.', example: 'ISERROR(A1)', parameters: [any('value')], returns: 'boolean', run: never, lazy: ([value]) => isError(value!()) }),
  define({ name: 'ISBLANK', group: 'Logic', about: 'If a cell is empty. An empty text is not empty.', example: 'ISBLANK(A1)', parameters: [any('value')], returns: 'boolean', run: never, lazy: ([value]) => value!() === null }),
  define({ name: 'AND', group: 'Logic', about: 'If all are true.', example: 'AND(A1 > 0, B1 > 0)', parameters: [{ name: 'tests', kind: 'grid', many: true }], returns: 'boolean', run: overBooleans((all) => all.every(Boolean)) }),
  define({ name: 'OR', group: 'Logic', about: 'If at least one is true.', example: 'OR(A1 > 0, B1 > 0)', parameters: [{ name: 'tests', kind: 'grid', many: true }], returns: 'boolean', run: overBooleans((all) => all.some(Boolean)) }),
  define({ name: 'NOT', group: 'Logic', about: 'The opposite.', example: 'NOT(A1)', parameters: [{ name: 'test', kind: 'boolean' }], returns: 'boolean', run: (value: boolean) => !value }),
];
