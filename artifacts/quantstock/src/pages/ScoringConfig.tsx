import { useState } from "react";
import {
  useListScoringConfigs,
  useSaveScoringConfig,
  getListScoringConfigsQueryKey,
  ScoringConfig as IScoringConfig,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { Plus, Settings2, AlertCircle, Save, X, Edit2 } from "lucide-react";
import { useToast } from "@/hooks/use-toast";

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Skeleton } from "@/components/ui/skeleton";
import { Badge } from "@/components/ui/badge";

const configSchema = z
  .object({
    sector: z
      .string()
      .optional()
      .transform((val) => (val === "" ? undefined : val)),
    valuationWeight: z.coerce.number().min(0).max(1),
    financialHealthWeight: z.coerce.number().min(0).max(1),
    profitabilityWeight: z.coerce.number().min(0).max(1),
    growthWeight: z.coerce.number().min(0).max(1),
    riskWeight: z.coerce.number().min(0).max(1),
    momentumWeight: z.coerce.number().min(0).max(1),
  })
  .refine(
    (data) => {
      const sum =
        data.valuationWeight +
        data.financialHealthWeight +
        data.profitabilityWeight +
        data.growthWeight +
        data.riskWeight +
        data.momentumWeight;
      // allow small floating point variance
      return Math.abs(sum - 1.0) <= 0.02;
    },
    {
      message: "Weights must sum to 1.0 (within 0.02)",
      path: ["valuationWeight"], // attach error to first field
    },
  );

type ConfigFormValues = z.infer<typeof configSchema>;

function editingTitle(sector: string | null | undefined): string {
  if (sector === null) return "Edit Platform Default";
  if (sector) return `Edit Sector Override: ${sector}`;
  return "Create Sector Override";
}

export default function ScoringConfig() {
  const queryClient = useQueryClient();
  const { toast } = useToast();

  const { data: configs, isLoading } = useListScoringConfigs();
  const saveConfig = useSaveScoringConfig();

  const [isEditing, setIsEditing] = useState(false);
  const [editingSector, setEditingSector] = useState<string | null | undefined>(
    undefined,
  );

  const form = useForm<ConfigFormValues>({
    resolver: zodResolver(configSchema),
    defaultValues: {
      sector: "",
      valuationWeight: 0.25,
      financialHealthWeight: 0.2,
      profitabilityWeight: 0.15,
      growthWeight: 0.15,
      riskWeight: 0.15,
      momentumWeight: 0.1,
    },
  });

  // Watch weights to show live sum
  const watchAllFields = form.watch();
  const currentSum =
    (Number(watchAllFields.valuationWeight) || 0) +
    (Number(watchAllFields.financialHealthWeight) || 0) +
    (Number(watchAllFields.profitabilityWeight) || 0) +
    (Number(watchAllFields.growthWeight) || 0) +
    (Number(watchAllFields.riskWeight) || 0) +
    (Number(watchAllFields.momentumWeight) || 0);

  const startEdit = (config?: IScoringConfig) => {
    if (config) {
      form.reset({
        sector: config.sector || "",
        valuationWeight: config.valuationWeight,
        financialHealthWeight: config.financialHealthWeight,
        profitabilityWeight: config.profitabilityWeight,
        growthWeight: config.growthWeight,
        riskWeight: config.riskWeight,
        momentumWeight: config.momentumWeight,
      });
      setEditingSector(config.sector);
    } else {
      form.reset({
        sector: "",
        valuationWeight: 0.25,
        financialHealthWeight: 0.2,
        profitabilityWeight: 0.15,
        growthWeight: 0.15,
        riskWeight: 0.15,
        momentumWeight: 0.1,
      });
      setEditingSector(undefined);
    }
    setIsEditing(true);
  };

  const cancelEdit = () => {
    setIsEditing(false);
    setEditingSector(undefined);
    form.reset();
  };

  const onSubmit = (data: ConfigFormValues) => {
    saveConfig.mutate(
      {
        data: {
          sector: data.sector || null,
          valuationWeight: data.valuationWeight,
          financialHealthWeight: data.financialHealthWeight,
          profitabilityWeight: data.profitabilityWeight,
          growthWeight: data.growthWeight,
          riskWeight: data.riskWeight,
          momentumWeight: data.momentumWeight,
        },
      },
      {
        onSuccess: async () => {
          toast({
            title: "Configuration Saved",
            description: `Successfully updated weights for ${data.sector || "Platform Default"}.`,
          });
          await queryClient.invalidateQueries({
            queryKey: getListScoringConfigsQueryKey(),
          });
          setIsEditing(false);
        },
        onError: (err: unknown) => {
          // The API surfaces { error: string }; narrow before reading it.
          const message =
            err &&
            typeof err === "object" &&
            "error" in err &&
            typeof (err as { error: unknown }).error === "string"
              ? (err as { error: string }).error
              : "Unknown error occurred.";
          toast({
            title: "Failed to save",
            description: message,
            variant: "destructive",
          });
        },
      },
    );
  };

  return (
    <div className="flex-1 w-full bg-background p-3 sm:p-6">
      <div className="container max-w-5xl mx-auto">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-8">
          <div>
            <h1 className="text-2xl sm:text-3xl font-extrabold tracking-tight flex items-center">
              <Settings2 className="w-7 h-7 sm:w-8 sm:h-8 mr-2 sm:mr-3 shrink-0 text-primary" />
              Scoring Configurations
            </h1>
            <p className="text-muted-foreground mt-2 max-w-2xl">
              Adjust the weight of each category used to compute the final stock
              score. The Platform Default applies to all stocks unless a
              sector-specific override is created.
            </p>
          </div>
          {!isEditing && (
            <Button
              onClick={() => startEdit()}
              className="min-h-11 w-full shadow-sm sm:min-h-9 sm:w-auto"
              data-testid="button-create-override"
            >
              <Plus className="w-4 h-4 mr-2" /> Add Sector Override
            </Button>
          )}
        </div>

        {isEditing ? (
          <Card className="mb-8 border-primary/20 shadow-md">
            <CardHeader className="bg-secondary/30 border-b pb-4">
              <CardTitle className="text-xl">
                {editingTitle(editingSector)}
              </CardTitle>
              <CardDescription>
                Weights are represented as decimals (e.g., 0.25 = 25%) and must
                sum to 1.0 within 0.02.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-6">
              <form
                onSubmit={form.handleSubmit(onSubmit)}
                className="space-y-6"
              >
                {editingSector !== null && (
                  <div className="max-w-sm space-y-2">
                    <label
                      htmlFor="sector-name"
                      className="text-sm font-medium"
                    >
                      Sector Name
                    </label>
                    <Input
                      id="sector-name"
                      placeholder="e.g. Technology"
                      {...form.register("sector")}
                      disabled={editingSector !== undefined} // cant change sector once created, only platform default is null
                      data-testid="input-sector"
                    />
                    <p className="text-sm text-muted-foreground">
                      Leave empty for platform default (if creating one)
                    </p>
                    {form.formState.errors.sector && (
                      <p className="text-sm text-destructive">
                        {form.formState.errors.sector.message}
                      </p>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-2 md:grid-cols-3 gap-6 p-4 bg-muted/20 rounded-xl border border-dashed">
                  <div className="space-y-2">
                    <label
                      htmlFor="valuation-weight"
                      className="text-sm font-medium"
                    >
                      Valuation
                    </label>
                    <Input
                      id="valuation-weight"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      {...form.register("valuationWeight")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor="financial-health-weight"
                      className="text-sm font-medium"
                    >
                      Financial Health
                    </label>
                    <Input
                      id="financial-health-weight"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      {...form.register("financialHealthWeight")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor="profitability-weight"
                      className="text-sm font-medium"
                    >
                      Profitability
                    </label>
                    <Input
                      id="profitability-weight"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      {...form.register("profitabilityWeight")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor="growth-weight"
                      className="text-sm font-medium"
                    >
                      Growth
                    </label>
                    <Input
                      id="growth-weight"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      {...form.register("growthWeight")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor="risk-weight"
                      className="text-sm font-medium"
                    >
                      Risk
                    </label>
                    <Input
                      id="risk-weight"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      {...form.register("riskWeight")}
                    />
                  </div>
                  <div className="space-y-2">
                    <label
                      htmlFor="momentum-weight"
                      className="text-sm font-medium"
                    >
                      Momentum
                    </label>
                    <Input
                      id="momentum-weight"
                      type="number"
                      step="0.01"
                      min="0"
                      max="1"
                      {...form.register("momentumWeight")}
                    />
                  </div>
                </div>

                {form.formState.errors.valuationWeight && (
                  <div className="flex items-center text-sm text-destructive font-medium p-3 bg-destructive/10 rounded-md">
                    <AlertCircle className="w-4 h-4 mr-2" />
                    {form.formState.errors.valuationWeight.message}
                  </div>
                )}

                <div className="flex flex-col gap-3 pt-4 border-t sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-4 text-sm font-medium">
                    <span className="text-muted-foreground">Total Sum:</span>
                    <span
                      className={`font-mono text-lg ${Math.abs(currentSum - 1.0) <= 0.02 ? "text-buy" : "text-destructive"}`}
                    >
                      {currentSum.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      onClick={cancelEdit}
                      disabled={saveConfig.isPending}
                    >
                      <X className="w-4 h-4 mr-2" /> Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={saveConfig.isPending}
                      data-testid="button-save-config"
                    >
                      <Save className="w-4 h-4 mr-2" />
                      {saveConfig.isPending
                        ? "Saving..."
                        : "Save Configuration"}
                    </Button>
                  </div>
                </div>
              </form>
            </CardContent>
          </Card>
        ) : null}

        <Card className="shadow-sm">
          <CardHeader>
            <CardTitle>Active Configurations</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {isLoading ? (
              <div className="p-6 space-y-4">
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
                <Skeleton className="h-10 w-full" />
              </div>
            ) : null}
            {!isLoading && configs && configs.length > 0 && (
              <>
                {/* Mobile: stacked cards — every weight stays visible. */}
                <div className="space-y-3 p-3 sm:hidden">
                  {configs.map((config) => (
                    <div
                      key={config.id}
                      className={`rounded-lg border p-3 ${config.sector === null ? "border-primary/30 bg-primary/5" : ""}`}
                    >
                      <div className="mb-2 flex items-center justify-between gap-2">
                        {config.sector === null ? (
                          <Badge
                            variant="default"
                            className="shadow-none rounded"
                          >
                            Platform Default
                          </Badge>
                        ) : (
                          <span className="font-medium text-foreground">
                            {config.sector}
                          </span>
                        )}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => startEdit(config)}
                          className="h-11 w-11 shrink-0 p-0 sm:h-8 sm:w-8"
                          aria-label={`Edit ${config.sector || "platform default"} weights`}
                          data-testid={`button-edit-${config.sector || "default"}`}
                        >
                          <Edit2 className="w-4 h-4 text-muted-foreground hover:text-primary" />
                        </Button>
                      </div>
                      <dl className="grid grid-cols-3 gap-x-3 gap-y-2 text-sm">
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            Valuation
                          </dt>
                          <dd className="font-mono">
                            {(config.valuationWeight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            Health
                          </dt>
                          <dd className="font-mono">
                            {(config.financialHealthWeight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            Profit
                          </dt>
                          <dd className="font-mono">
                            {(config.profitabilityWeight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            Growth
                          </dt>
                          <dd className="font-mono">
                            {(config.growthWeight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            Risk
                          </dt>
                          <dd className="font-mono">
                            {(config.riskWeight * 100).toFixed(0)}%
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted-foreground">
                            Momentum
                          </dt>
                          <dd className="font-mono">
                            {(config.momentumWeight * 100).toFixed(0)}%
                          </dd>
                        </div>
                      </dl>
                    </div>
                  ))}
                </div>
                <div className="hidden sm:block">
                  <Table>
                    <TableHeader className="bg-secondary/40">
                      <TableRow>
                        <TableHead className="font-bold text-foreground">
                          Target
                        </TableHead>
                        <TableHead className="text-right">Valuation</TableHead>
                        <TableHead className="text-right">Health</TableHead>
                        <TableHead className="text-right">Profit</TableHead>
                        <TableHead className="text-right">Growth</TableHead>
                        <TableHead className="text-right">Risk</TableHead>
                        <TableHead className="text-right">Momentum</TableHead>
                        <TableHead className="text-right w-24">
                          Action
                        </TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {configs.map((config) => (
                        <TableRow
                          key={config.id}
                          className={
                            config.sector === null
                              ? "bg-primary/5 font-medium"
                              : ""
                          }
                        >
                          <TableCell>
                            {config.sector === null ? (
                              <Badge
                                variant="default"
                                className="shadow-none rounded"
                              >
                                Platform Default
                              </Badge>
                            ) : (
                              <span className="font-medium text-foreground">
                                {config.sector}
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {(config.valuationWeight * 100).toFixed(0)}%
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {(config.financialHealthWeight * 100).toFixed(0)}%
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {(config.profitabilityWeight * 100).toFixed(0)}%
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {(config.growthWeight * 100).toFixed(0)}%
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {(config.riskWeight * 100).toFixed(0)}%
                          </TableCell>
                          <TableCell className="text-right font-mono">
                            {(config.momentumWeight * 100).toFixed(0)}%
                          </TableCell>
                          <TableCell className="text-right">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => startEdit(config)}
                              aria-label={`Edit ${config.sector || "platform default"} weights`}
                              className="h-11 w-11 p-0 sm:h-8 sm:w-8"
                              data-testid={`button-edit-${config.sector || "default"}`}
                            >
                              <Edit2 className="w-4 h-4 text-muted-foreground hover:text-primary" />
                            </Button>
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </>
            )}
            {!isLoading && !(configs && configs.length > 0) && (
              <div className="p-8 text-center text-muted-foreground">
                No configurations found.
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
