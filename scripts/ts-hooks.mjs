// Node resolve hook: lets `node --import ./scripts/register.mjs` run the game's TypeScript (extensionless imports).
export async function resolve(specifier, context, next) {
  if (/^\.{1,2}\//.test(specifier) && !/\.[cm]?[jt]s$|\.json$/.test(specifier)) {
    try {
      return await next(specifier + '.ts', context);
    } catch {
      // fall through to the default resolution
    }
  }
  return next(specifier, context);
}
