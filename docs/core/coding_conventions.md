# Coding Conventions & Clean Code Standards

This document establishes the code quality and development conventions for this project.

## TypeScript Standards

- **Strict Mode**: `strict: true` is mandatory in both frontend and backend configurations.
- **Explicit Return Types**: Always specify return types on public methods, service functions, and controller endpoints to avoid implicit compiler inferences.
- **Interfaces vs Types**:
  - Use `interface` for object shapes, class implementations, and extendable models.
  - Use `type` for unions, intersections, primitives, tuples, and aliases.
- **Avoid `any`**: The use of `any` is strictly prohibited. If a type is unknown, use `unknown` and perform type narrowing.

---

## Backend Conventions (NestJS)

- **Dependency Injection**: Use constructor-based dependency injection. Avoid referencing the container manually.
- **DTOs**: Always use Data Transfer Objects (DTOs) with class-validator decorators for handling controller route payloads.
- **Async/Await**: Always return promises when performing async work, and explicitly mark async methods. Avoid raw callback functions.
- **Error Handling**:
  - Do not expose raw Database or internal system errors to the client.
  - Catch errors in services, throw custom application exceptions (e.g. `NotFoundException`, `UnauthorizedException`), and let NestJS Exception Filters map them to HTTP responses.

```typescript
// Good practice
@Get(':id')
async findOne(@Param('id') id: string): Promise<ContactResponseDto> {
  try {
    return await this.contactService.findById(id);
  } catch (error) {
    throw new NotFoundException(`Contact with ID ${id} not found`);
  }
}
```

---

## Frontend Conventions (React/Next.js)

- **Component Structure**:
  - Prefer functional components with explicit React TypeScript typing (`React.ReactNode` or component props interfaces).
  - Define state and hooks at the top of the component file.
- **State Management Rules**:
  - **Local UI state**: Use React's `useState` for state scoped to a single component or immediate parent.
  - **Global UI state**: Use `Zustand` for cross-component client-only states (e.g., drawer toggles, active chat room ID).
  - **Server state**: Use `React Query` (`@tanstack/react-query`) for all remote API data, mutators, cache invalidation, and data sync. Do not sync server responses to Zustand or local state manually.

---

## CSS & Styling (Mantine UI)

- **Component Props**: Use Mantine's built-in props (`p`, `m`, `bg`, `c`, `fw`) for standard spacing, colors, and layout modifiers.
- **CSS Modules**: For custom layout overrides or animations, use CSS modules (`*.module.css`) combined with PostCSS presets. Avoid inline styling (`style={{...}}`).
- **Responsive Design**: Use Mantine's `<SimpleGrid>`, `<Flex>`, and media queries based on defined breakpoints (`xs`, `sm`, `md`, `lg`, `xl`).
