export type ApiResponse<T = unknown> =
    | { success: true; data: T; message: string }
    | { success: false; error: { code: string; message: string; details?: unknown } };
