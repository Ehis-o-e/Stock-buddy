# Stockbuddy coding style

Write code a beginner can follow. Keep the main path easy to read from top to bottom.

## Naming and file layout

- Use short, broad names when the module already provides context. For example, `signIn` is enough inside the auth module. Use distinct names for functions that do different jobs, especially when they appear together.
- Group feature files under `src/modules/<feature>/`. Keep a feature's routes, controller, service, validation schemas, and database queries together. Put generic helpers and middleware in `src/shared/` and keep workspace packages in `core/`.
- Group functions by workflow. Put the functions callers start with before their private helpers so readers see the main steps first. Keep workflow-specific constants near the code that uses them.

## Simplicity and encapsulation

- Prefer direct control flow, standard library methods, and small functions with one clear job. Use readable string operations or a standard parser wherever practical instead of regular expressions.
- Hide details such as token handling, database queries, and parsing inside the module that owns them. Expose only what callers need. Add a helper or layer when it makes the calling code easier to understand.
- Keep the main function focused on the steps that explain the feature. Move a detail into a well-named helper when a reader can understand the main flow without knowing how that detail works.
- Give every function a short comment explaining what it does, even when its name is self-explanatory. Mention any condition a reader needs to understand to use or change it safely.
- Add short comments at meaningful steps in multi-stage services. Explain why a step happens there, even when the function name already says what it does.

## Tools

- Use the Ponytail skill when writing new code, fixing bugs, or refactoring. Choose the simplest implementation that fully solves the task.
- Use `karpathy-guidelines` when writing, reviewing, or refactoring code. State assumptions, keep edits focused, and make the result easy to verify.
- Use pstack skills where they fit. Minimize reader load when shaping code and verify the behavior before reporting completion.
- Use Fallow primarily to spot complex functions and unnecessary branches. Read the code behind each finding and simplify it when the result is easier to follow.
- Use the Cloudflare security skill when changing or reviewing Cloudflare security settings.

## Tests

- The purpose of a test is to prove the feature delivers the result the caller needs. Test through the interface the caller uses.
- Start with the smallest set of tests that proves the main flow. Add a case when it covers a distinct outcome or prevents a known regression. Avoid repeating the same outcome with different inputs or testing private helpers separately when an end-to-end test already proves the behavior.
- Mock external services at the provider boundary. Check that a stored company is returned without calling the provider, and that a provider result is saved and reused on the next lookup.

## Database queries and transactions

- Keep transactions short and within the configured timeout. Avoid per-record database queries inside loops; fetch existing rows in batches and use bulk writes where practical. Keep external calls outside transactions.
