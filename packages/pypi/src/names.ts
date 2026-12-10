// PEP 508's rule for a project name: ASCII letters and digits, with `.`, `_`
// and `-` allowed between them.
const PROJECT_NAME_RE = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/i;

/** Whether `name` is a valid PyPI project name. */
export const isProjectName = (name: string): boolean => PROJECT_NAME_RE.test(name);

/**
 * PEP 503's normalized form of a project name, which addresses it on an index:
 * runs of `-`, `_` and `.` become one `-`, and letters are lowercased.
 * `Foo.Bar_Baz` is `foo-bar-baz`.
 */
export const normalizeName = (name: string): string => name.replace(/[-_.]+/g, "-").toLowerCase();

/** A version of a project as PyPI writes a pin: `requests==2.32.3`. */
export const formatPin = (name: string, version: string): string => `${name}==${version}`;
