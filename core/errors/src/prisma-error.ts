const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null

export const isPrismaKnownRequestErrorCode = (
  error: unknown,
  code: string
): boolean => isObject(error) && error.code === code

export const isPrismaUniqueConstraintError = (error: unknown): boolean =>
  isPrismaKnownRequestErrorCode(error, 'P2002')
