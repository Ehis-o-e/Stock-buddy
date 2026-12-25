# Stockbuddy coding style

Write code a beginner can follow. Keep the main path easy to read from top to bottom.

## Naming and file layout

- Use short, broad names when the module already provides context. For example, `signIn` is enough inside the auth module. Use distinct names for functions that do different jobs, especially when they appear together.
- Use domain terms to name important responsibilities and operations so readers can find the code that implements a business rule.
- Group feature files under `src/modules/<feature>/`. Keep a feature's routes, controller, service, validation schemas, and database queries together. Put generic helpers and middleware in `src/shared/` and keep workspace packages in `core/`.
- Group functions by workflow. Put the functions callers start with before their private helpers so readers see the main steps first. Keep workflow-specific constants near the code that uses them.

## Simplicity and encapsulation

- Prefer direct control flow, standard library methods, and small functions with one clear job.
- Avoid regular expressions for business rules. Use readable string operations, lookup tables, or a standard parser. Use a regex only when it is clearer than those options. Give a non-obvious pattern a name and a short comment that explains what it accepts.
- Keep the main function focused on the steps that explain the feature. Move a detail into a well-named helper when a reader can understand the main flow without knowing how that detail works.
- Expose operations that express what callers need to do. Avoid getters and setters that make callers manage internal state. Give non-essential options sensible defaults and keep implementation choices out of public parameters unless callers need to control them.
- Follow the [commenting and documentation standards](#commenting-and-documentation-standards) for function comments and multi-stage services.

## Software Design Guidelines

### Module decomposition

Use `codebase-design` when choosing module boundaries or reviewing what an interface should expose to callers.

- Choose boundaries that reduce overall system complexity. Evaluate cohesion, coupling, information hiding, and how easily a reader can understand the workflow across modules.
- Keep functionality together when it relies on the same internal knowledge, eliminates duplicate logic, or gives callers a simpler interface. Separate responsibilities when they are genuinely independent or combining them makes the design harder to understand or change.
- Keep domain logic in its owning module. Separate general-purpose mechanisms from specialized business rules when each can have a clear responsibility and interface. Hide details such as token handling, database queries, and parsing inside the owning module, and expose only what callers need.
- Add files as features need them. Require a concrete design benefit before splitting a file or function or adding an abstraction layer. Avoid arbitrary size limits, heavy abstractions, and wrappers that delegate without simplifying the caller's work or hiding a meaningful detail.
- Apply the same test to development practices and architectural or design patterns. Identify the problem before adding a class, interface, factory, repository, or layer. Explain how its benefit justifies the complexity it adds to the system.
- Prefer composition over implementation inheritance when it reduces coupling. Use interfaces to define meaningful contracts that interchangeable implementations can honour. Avoid inheritance hierarchies that serve no clear purpose.
- Build in increments around coherent domain responsibilities. Keep abstractions useful as individual feature requests arrive and preserve maintainability when choosing what to deliver in each increment.

### Design priorities

- Identify the essential requirements, business invariants, and constraints before choosing a design. Make them easy to find in the owning module and keep secondary details behind its interface.
- Distinguish complexity required by the domain from complexity introduced by the implementation. Remove avoidable complexity and defer features and abstractions until there is a demonstrated need. Preserve security, correctness, and data integrity when simplifying or optimising a design.

### Performance-oriented design

- Identify expensive operations such as database queries, network and external API requests, file I/O, and intensive computation. Avoid redundant work, repeated retrieval, and unnecessary serial execution of independent asynchronous operations.
- Consider batching, caching, and concurrency when the workload justifies them. Avoid premature optimisation and extra infrastructure. Follow the [database guidance](#database-queries-and-transactions) for batching queries and keeping external calls outside transactions.
- Identify the performance-critical paths. Minimise unnecessary processing, I/O, and special cases on those paths. Move non-essential work outside them where correctness permits. Keep the flow easy to follow and document significant decisions and trade-offs.

For a proposed performance optimisation, follow these steps.

1. Establish a measurable baseline using representative workloads and environments where possible. Account for network latency and database location.
2. Identify the bottleneck through profiling, benchmarking, or tracing.
3. Explain the proposed change, expected impact, and trade-offs in the design proposal.
4. Implement the optimisation after developer approval.
5. Measure again under comparable conditions.
6. Verify correctness and assess the added complexity. Support any claimed performance improvement with measurements.

Choose metrics that fit the operation, such as request latency and response-time percentiles, database query time, external API response time, throughput, resource utilisation, and error rates.

### Error handling

Use `pstack:principle-boundary-discipline` when designing validation and error handling at system boundaries. Use `pstack:principle-make-operations-idempotent` when a state-changing operation may be retried or interrupted partway through.

- Design interfaces to reduce the error-handling work callers must do. Where the contract permits it, define routine cases as valid outcomes and distinguish them from genuine failures.
- Make operations idempotent when repeated requests should have the same effect, especially when callers may need to retry.
- Handle recoverable errors within the module that has enough context to recover safely. Consolidate common handling where it can preserve meaningful failure information.
- Validate untrusted inputs at the receiving boundary and pass validated inputs to the code that applies business rules.
- Surface genuine failures to the caller or responsible error handler and preserve data integrity.

### Alternative design review

Use `pstack:architect` with a checkpoint to sketch and compare significant designs. Keep the sketches in the review proposal and follow the approval step in the [comments-first workflow](#mandatory-comments-first-workflow).

- Compare at least two viable, meaningfully different designs for significant features, architectural changes, and other consequential design decisions. Reserve this comparison for decisions with meaningful trade-offs.
- Explore different module boundaries, interfaces, responsibilities, or execution strategies. Draft the module responsibilities, interface comments, and function signatures for each alternative before writing implementation code.
- Evaluate each design's decomposition and error handling. Compare interface simplicity, overall complexity, information hiding, cohesion and coupling, error-handling complexity, maintainability, extensibility, and implementation and performance trade-offs.
- For each alternative, identify the responsibilities and constraints that matter most. Justify its abstractions, review what its interfaces expose, and identify expensive operations and the critical execution path. Explain how to verify correctness and, where relevant, performance.
- Consider combining compatible strengths from different alternatives.

## Commenting and Documentation Standards

### Commenting principles

- Treat comments as part of software design. Use them to reduce the amount readers must keep in mind and help callers work with abstractions without learning their internals.
- Write for someone reading the code for the first time. Use higher-level comments to explain the purpose and give readers a mental model. Use lower-level comments to make details precise when the code leaves them implicit.
- Describe the behavior directly in code comments. Omit roadmap phases and milestone labels.
- Avoid repeating information already clear from names, types, or statements. Give every function a short comment, even when its name is self-explanatory. Explain its role and mention any condition a reader needs to understand to use or change it safely.
- If unclear names or unnecessary complexity make the code hard to explain, improve the names or simplify the design. Before implementing an abstraction, revisit its responsibilities, boundaries, or contract if it is hard to describe or requires callers to learn a long list of exceptions or internal steps.

### Commenting conventions

Use `pstack:technical-writing` when drafting or reviewing interface comments, design proposals, or technical documentation. Follow the JSDoc and comment conventions below.

- **Interface comments.** Use JSDoc at module entry points and on exported functions to explain their responsibilities and the abstractions they expose. Document inputs, outputs, constraints, guarantees, side effects, and failure conditions wherever callers need that information.
- **Data structure and variable comments.** Document non-obvious units, invariants, formats, constraints, and state meanings at the relevant declaration. For example, say whether a page number is a one-based PDF position or a printed page label.
- **Implementation comments.** Explain what non-obvious logic accomplishes and why it is necessary. At meaningful steps in multi-stage services, use short comments to explain why the step happens there, such as an ordering constraint or an invariant it protects. Let the code show how individual statements execute.
- **Cross-module comments.** Document shared assumptions, dependencies, and architectural decisions at the owning declaration or in a central design note. Keep detailed explanations in one place and reference them from dependent code where they matter.
- Record essential business invariants at the declaration that governs them when the names and types leave those guarantees implicit.

### Mandatory comments-first workflow

Draft the contract beside each new or changed interface before implementing it. For features, significant modifications to existing functionality, and architectural changes, follow these steps.

1. Inspect the existing codebase and understand the requirements. Use `pstack:how` when tracing runtime behavior or ownership across files.
2. Identify the files, modules, functions, and design decisions involved.
3. For significant decisions, use the [alternative design review](#alternative-design-review) to draft and evaluate the alternatives and select a recommendation.
4. Draft the proposed file structure, interface comments, function signatures, and important data structure declarations for the recommended design. Leave implementation logic out of the draft.
5. Describe the proposed execution flow for each relevant file. Cover its responsibilities, inputs, outputs, algorithms, conditional branches, dependencies, and failure conditions.
6. Present the proposed structure, comments, declarations, and execution flows to the user for review. Include the key responsibilities and constraints, the rationale for the proposed abstractions and public interface, the relevant critical paths and expensive operations, and how correctness and performance will be verified. When alternatives were evaluated, include the comparison and explain the recommendation and its trade-offs.
7. **Stop and wait for the user's explicit approval before writing implementation code.**
8. Implement the approved design and add meaningful implementation comments where needed.
9. Verify that the final implementation matches the approved design decisions, interfaces, and documented contracts. Use `pstack:principle-prove-it-works` to check the implemented behavior directly.

Discuss any significant deviation with the user before implementing it. Keep the detailed execution flow in the review proposal for discussion and learning. Carry into production comments only the details a caller or maintainer needs.

### Comment maintenance

- Keep comments concise, accurate, and close to the code they describe.
- Update comments in the same change as the behavior they document. Remove redundant or obsolete comments.
- Verify that callers can understand and use a module from its public declarations and interface documentation alone.

## Tools

- Use the Ponytail skill when writing new code, fixing bugs, or refactoring. Choose the simplest implementation that fully solves the task.
- Use `karpathy-guidelines` when writing, reviewing, or refactoring code. State assumptions, keep edits focused, and make the result easy to verify.
- Use pstack skills where they fit. Minimize reader load when shaping code and verify the behavior before reporting completion.
- Use Fallow primarily to spot complex functions and unnecessary branches. Read the code behind each finding and simplify it when the result is easier to follow.
- Use the Cloudflare security skill when changing or reviewing Cloudflare security settings.

## Tests

- The purpose of a test is to prove the feature delivers the result the caller needs. Test through the interface the caller uses.
- Start with the smallest set of tests that proves the main flow. Add a case when it covers a distinct outcome or prevents a known regression. Avoid repeating the same outcome with different inputs or testing private helpers separately when an end-to-end test already proves the behavior.
- Cover observable business rules, meaningful edge cases, and failure conditions. Use tests of public contracts to verify that refactoring preserves behavior.
- For a bug fix, write a failing regression test that reproduces the problem before making the fix where practical. Use test-driven development alongside deliberate design of responsibilities and interfaces.
- Mock external services at the provider boundary. Check that a stored company is returned without calling the provider, and that a provider result is saved and reused on the next lookup.

## Database queries and transactions

- Keep transactions short and within the configured timeout. Avoid per-record database queries inside loops; fetch existing rows in batches and use bulk writes where practical. Keep external calls outside transactions.
