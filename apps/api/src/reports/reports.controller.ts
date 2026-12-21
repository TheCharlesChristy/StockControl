import { Controller, Get, Inject, Param, Query, Req } from "@nestjs/common";
import type { ReportId, ReportSummary, ReportView } from "@stockcontrol/contracts";
import { reportIds, resourceUnavailable, validationFailed } from "@stockcontrol/contracts";
import { ApplicationFailureException } from "@stockcontrol/platform";
import type { FastifyRequest } from "fastify";

import { API_TOKENS } from "../api.tokens";
import { currentUser, requireCapability } from "../auth/request-context";
import { requireUuidParameter, singleQueryValue } from "../inventory/request-parsing";
import type { ReportsService } from "./reports.service";

export const REPORT_SUMMARIES: readonly ReportSummary[] = [
  {
    id: "stock-value",
    title: "What the stock is worth",
    description: "What is on the shelves and in vans, by location.",
    usesDates: false,
  },
  {
    id: "job-materials",
    title: "Materials used on each job",
    description: "Cost and quantities by job, by month.",
    usesDates: true,
  },
  {
    id: "usage",
    title: "What gets used",
    description: "What is used, with a level you could set.",
    usesDates: true,
  },
  {
    id: "low-stock",
    title: "Running low",
    description: "Everything below its minimum, by supplier.",
    usesDates: false,
  },
  {
    id: "movements",
    title: "Every stock change",
    description: "Every ledger entry for any dates.",
    usesDates: true,
  },
  {
    id: "closed-job-stock",
    title: "Stock left on closed jobs",
    description: "Stock still sitting at the site of a finished job.",
    usesDates: false,
  },
];

function reportIdOf(value: string): ReportId {
  const id = reportIds.find((candidate) => candidate === value);

  if (id === undefined) {
    throw new ApplicationFailureException(
      resourceUnavailable({ detail: "That report was not found." }),
    );
  }

  return id;
}

@Controller()
export class ReportsController {
  public constructor(@Inject(API_TOKENS.reportsService) private readonly reports: ReportsService) {}

  @Get("reports")
  public list(@Req() request: FastifyRequest): { readonly reports: readonly ReportSummary[] } {
    requireCapability(request, "viewReports");

    return { reports: REPORT_SUMMARIES };
  }

  @Get("reports/:id")
  public async run(
    @Req() request: FastifyRequest,
    @Param("id") id: string,
    @Query("from") rawFrom?: unknown,
    @Query("to") rawTo?: unknown,
    @Query("locationId") rawLocationId?: unknown,
  ): Promise<{ readonly report: ReportView }> {
    requireCapability(request, "viewReports");

    const from = singleQueryValue(rawFrom, "from");
    const to = singleQueryValue(rawTo, "to");
    const locationId = singleQueryValue(rawLocationId, "locationId");

    if ([from, to].some((value) => value !== undefined && value.length > 10)) {
      throw new ApplicationFailureException(validationFailed({ from: ["Choose a date."] }));
    }

    return {
      report: await this.reports.run(
        reportIdOf(id),
        {
          ...(from === undefined ? {} : { from }),
          ...(to === undefined ? {} : { to }),
          ...(locationId === undefined || locationId.length === 0
            ? {}
            : { locationId: requireUuidParameter(locationId, "location") }),
        },
        currentUser(request).id,
      ),
    };
  }
}
