# Layered architecture

The application is being migrated to four explicit layers.

| Layer | Responsibility | Allowed dependencies |
| --- | --- | --- |
| `src/core` | Stable domain types, policies, and ports | Standard library types only |
| `src/application` | Use cases and orchestration | `src/core` |
| `src/infrastructure` | Bun, Node, network, filesystem, and provider adapters | `src/core` and external packages |
| `src/interface` | CLI, Ink, MCP, and transport adapters | `src/application`, `src/core`, and `src/infrastructure` composition roots |

## Dependency rules

1. Core modules must not import UI, provider SDKs, process globals, or
   infrastructure adapters.
2. Application services depend on ports and domain types. They receive runtime
   capabilities through constructors or use-case arguments.
3. Infrastructure implements ports. It is the only layer that may directly
   access Bun or Node APIs.
4. Interface adapters translate command-line, terminal, and wire formats into
   application inputs. They do not contain business policy.
5. Composition roots create infrastructure adapters once and pass them into
   application services.

`src/core/ports` and `src/core/result.ts` are the first migration seam. New
code should use these ports, while existing legacy modules can be migrated one
boundary at a time without changing user-visible behavior.

