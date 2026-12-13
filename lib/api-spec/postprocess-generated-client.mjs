import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const generatedClientPath = path.resolve(
  process.cwd(),
  "../api-client-react/src/generated/api.ts",
);
const generatedClient = await readFile(generatedClientPath, "utf8");
const unfilteredType =
  "type SecondParameter<T extends (...args: never) => unknown> = Parameters<T>[1];";
const filteredType =
  "type SecondParameter<T extends (...args: never) => unknown> = NonNullable<Parameters<T>[1]>;";

let updatedClient = generatedClient;
if (updatedClient.includes(unfilteredType)) {
  updatedClient = updatedClient.replace(unfilteredType, filteredType);
} else if (!updatedClient.includes(filteredType)) {
  throw new Error("Unexpected Orval SecondParameter type in generated client.");
}

const historyRangeValues = "'1m' | '6m' | '1y' | '5y'";
const historyRangeType = "StockPriceHistoryRange";
const historyRangeAlias = `type ${historyRangeType} = ${historyRangeValues};`;
const historyRangeOccurrences =
  updatedClient.split(historyRangeValues).length - 1;

if (historyRangeOccurrences > 0) {
  updatedClient = updatedClient.replaceAll(
    historyRangeValues,
    historyRangeType,
  );
  const awaitedInputType = "type AwaitedInput<T> = PromiseLike<T> | T;";

  if (updatedClient.includes(awaitedInputType)) {
    updatedClient = updatedClient.replace(
      awaitedInputType,
      `${historyRangeAlias}\n\n${awaitedInputType}`,
    );
  } else {
    throw new Error(
      "Unable to locate the generated API type alias insertion point.",
    );
  }
} else if (!updatedClient.includes(historyRangeAlias)) {
  throw new Error("Unexpected generated stock price history range type.");
}

const mutationSetupPattern =
  /const \{mutation: mutationOptions, request: requestOptions\} = options \?\s+options\.mutation && 'mutationKey' in options\.mutation && options\.mutation\.mutationKey \?\s+options\s+: \{\.\.\.options, mutation: \{\.\.\.options\.mutation, mutationKey\}\}\s+: \{mutation: \{ mutationKey, \}, request: undefined\};/g;
const mutationSetupMatches = [...updatedClient.matchAll(mutationSetupPattern)];

if (mutationSetupMatches.length === 0) {
  throw new Error("Expected at least one generated mutation option ternary.");
}

updatedClient = updatedClient.replace(
  mutationSetupPattern,
  `const resolvedOptions = options ?? { mutation: { mutationKey } };
const hasMutationKey =
  resolvedOptions.mutation &&
  'mutationKey' in resolvedOptions.mutation &&
  resolvedOptions.mutation.mutationKey;
const mutationOptionsAndRequest = hasMutationKey
  ? resolvedOptions
  : {
      ...resolvedOptions,
      mutation: { ...resolvedOptions.mutation, mutationKey },
    };
const { mutation: mutationOptions, request: requestOptions } =
  mutationOptionsAndRequest;`,
);

await writeFile(generatedClientPath, updatedClient);

// Orval emits pattern regexes via the RegExp constructor (e.g.
// new RegExp('^[0-9]{10}$')). Rewrite them as literals with the concise
// \d class so the generated Zod schemas stay lint-clean on every codegen
// (SonarLint S6325/S6353) instead of hand-editing generated output.
const generatedZodPath = path.resolve(
  process.cwd(),
  "../api-zod/src/generated/api.ts",
);
const generatedZod = await readFile(generatedZodPath, "utf8");
const regExpConstructor = "new RegExp('^[0-9]{10}$')";
const regExpLiteral = String.raw`/^\d{10}$/`;
if (
  !generatedZod.includes(regExpConstructor) &&
  !generatedZod.includes(regExpLiteral)
) {
  throw new Error("Unexpected generated Zod RegExp pattern.");
}
await writeFile(
  generatedZodPath,
  generatedZod.replaceAll(regExpConstructor, regExpLiteral),
);
