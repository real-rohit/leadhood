import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "warn",
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/set-state-in-effect": "off",
      "react/no-unescaped-entities": "off",
      "@next/next/no-img-element": "off",
      "import/no-anonymous-default-export": "off"
    }
  },
  // Colors come from design/tokens.json (npm run tokens:gen). No hex / rgb literals in
  // app code: use cssVar.* / var(--color-*) or a theme color name such as "primary".
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/theme/tokens.generated.ts", "src/components/catalogs/catalog-theme.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector: "Literal[raw=/^['\"].*(#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|(?=[0-9]*[a-fA-F])[0-9a-fA-F]{3}|000)\\b|\\brgba?\\()/]",
          message: "Color literal: use a design token (cssVar.*, var(--color-*) or a theme color name). Edit design/tokens.json to add one.",
        },
        {
          selector: "TemplateElement[value.raw=/#([0-9a-fA-F]{8}|[0-9a-fA-F]{6}|(?=[0-9]*[a-fA-F])[0-9a-fA-F]{3}|000)\\b|\\brgba?\\(/]",
          message: "Color literal: use a design token (cssVar.*, var(--color-*) or a theme color name). Edit design/tokens.json to add one.",
        },
      ],
    },
  },
]);

export default eslintConfig;
