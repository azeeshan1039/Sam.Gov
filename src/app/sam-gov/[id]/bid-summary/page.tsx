"use client";

import { samGovAttachmentUrls } from "@/lib/sam-gov-attachments";
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import type { SamGovOpportunity } from "@/types/sam-gov";
import {
  fetchAnalyzedContractSummaryAsync,
  pollExistingJob,
  type AnalysisProgress,
} from "@/ai/flows/summarize-contract-opportunity";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import Loading from "@/app/loading";
import { PageBand, PageMain } from "@/components/design/PageFrame";
import DOMPurify from "dompurify";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { CollapsibleSection } from "@/components/ui/collapsible-section";
import {
  ClipboardList,
  FileText,
  ShoppingCart,
  Terminal,
  AlertCircle,
  Send,
  MessageCircle,
  Bot,
  User,
  Building2,
  DollarSign,
  Users,
  CheckCircle,
  List,
  Package,
  FileSearch,
  Handshake,
  ArrowLeft,
  Truck,
  Scale,
  Gavel,
  Wrench,
  Paperclip,
  AlertTriangle,
  RefreshCw,
} from "lucide-react";
import { Input } from "@/components/ui/input";
import type { OngoingBid } from "@/types/sam-gov";

type ChatMessage = { role: "agent" | "user"; content: string };

// Map of backend schema keys -> { friendly title, icon, display order }.
// The backend's analyze pipeline returns a flat object with these 10 top-level keys
// (see EXTRACTION_PROMPT in backendGOVAI/app.py). Anything else falls through to the
// default icon and a humanized title.
const sectionMeta: Record<string, { title: string; icon: React.ReactNode; order: number }> = {
  solicitation_metadata: {
    title: "Solicitation Metadata",
    icon: <FileSearch className="h-5 w-5 text-primary" />,
    order: 1,
  },
  product_line_items: {
    title: "Products & Specifications",
    icon: <Package className="h-5 w-5 text-primary" />,
    order: 2,
  },
  technical_requirements: {
    title: "Technical Requirements",
    icon: <Wrench className="h-5 w-5 text-primary" />,
    order: 3,
  },
  pricing_clin_information: {
    title: "Pricing & CLIN Information",
    icon: <DollarSign className="h-5 w-5 text-primary" />,
    order: 4,
  },
  delivery_information: {
    title: "Delivery Information",
    icon: <Truck className="h-5 w-5 text-primary" />,
    order: 5,
  },
  submission_requirements: {
    title: "Submission Requirements",
    icon: <ClipboardList className="h-5 w-5 text-primary" />,
    order: 6,
  },
  evaluation_criteria: {
    title: "Evaluation Criteria",
    icon: <Scale className="h-5 w-5 text-primary" />,
    order: 7,
  },
  compliance_regulatory: {
    title: "Compliance & Regulatory",
    icon: <Gavel className="h-5 w-5 text-primary" />,
    order: 8,
  },
  amendments_attachments: {
    title: "Amendments & Attachments",
    icon: <Paperclip className="h-5 w-5 text-primary" />,
    order: 9,
  },
  disqualification_risk_factors: {
    title: "Disqualification Risk Factors",
    icon: <AlertTriangle className="h-5 w-5 text-primary" />,
    order: 10,
  },
};

function formatKey(key: string): string {
  return key
    .replace(/_/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function renderValue(value: any, depth: number = 0): React.ReactNode {
  if (value === null || value === undefined) {
    return <span className="text-muted-foreground italic">N/A</span>;
  }

  if (typeof value === "string") {
    // Check if it's a URL
    if (value.startsWith("http://") || value.startsWith("https://")) {
      return (
        <a
          href={value}
          target="_blank"
          rel="noopener noreferrer"
          className="text-primary hover:underline break-all"
        >
          {value}
        </a>
      );
    }
    // Check if it's multi-line
    if (value.includes("\n")) {
      return (
        <div className="whitespace-pre-wrap text-sm leading-relaxed">
          {value}
        </div>
      );
    }
    return <span className="text-foreground">{value}</span>;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return <span className="tabular-nums text-foreground">{String(value)}</span>;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <span className="text-muted-foreground italic">None</span>;
    }

    // Check if array contains simple strings/numbers
    if (value.every((item) => typeof item === "string" || typeof item === "number")) {
      return (
        <ul className="list-disc list-inside space-y-1 ml-2">
          {value.map((item, i) => (
            <li key={i} className="text-sm">{String(item)}</li>
          ))}
        </ul>
      );
    }

    // Complex array items
    return (
      <div className="space-y-4">
        {value.map((item, i) => (
          <div key={i} className="bg-muted/30 rounded-lg p-4 border border-border">
            <div className="text-xs font-medium text-muted-foreground mb-3 pb-2 border-b border-border/50">Item {i + 1}</div>
            {renderValue(item, depth + 1)}
          </div>
        ))}
      </div>
    );
  }

  if (typeof value === "object") {
    const entries = Object.entries(value);
    if (entries.length === 0) {
      return <span className="text-muted-foreground italic">Empty</span>;
    }

    return (
      <div className="space-y-3">
        {entries.map(([k, v]) => (
          <div key={k} className="border-l-2 border-primary/20 pl-3 py-1">
            <div className="text-sm font-semibold text-muted-foreground mb-1">
              {formatKey(k)}
            </div>
            <div className="ml-1">{renderValue(v, depth + 1)}</div>
          </div>
        ))}
      </div>
    );
  }

  return <span>{String(value)}</span>;
}

// Dedicated renderer for the product_line_items array. Renders one card per
// product with model number, brand, qty, description, and a bulleted list of
// every specification — preserving the bullets the AI extracted verbatim.
function renderProductLineItems(items: any): React.ReactNode {
  if (!Array.isArray(items) || items.length === 0) {
    return <span className="text-muted-foreground italic">No products extracted.</span>;
  }

  return (
    <div className="space-y-4">
      {items.map((item: any, idx: number) => {
        const partNo = item?.nsn_or_part_number || item?.line_item_number || `Item ${idx + 1}`;
        const specs: any = item?.specifications;
        const salient: any = item?.salient_characteristics;
        return (
          <div
            key={idx}
            className="rounded-lg border border-border bg-card p-4 space-y-3"
          >
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="text-xs font-medium text-muted-foreground">
                Product {idx + 1}
              </span>
              <span className="min-w-0 tabular-nums text-sm font-semibold text-primary [overflow-wrap:anywhere]">
                {String(partNo)}
              </span>
              {item?.brand && (
                <span className="text-sm text-muted-foreground">
                  · {String(item.brand)}
                </span>
              )}
              {item?.quantity != null && (
                <span className="ml-auto rounded-md bg-primary/10 px-2 py-0.5 text-xs font-semibold text-primary">
                  Qty: {String(item.quantity)}
                  {item?.unit_of_measure ? ` ${String(item.unit_of_measure)}` : ""}
                </span>
              )}
            </div>

            {item?.description && (
              <div className="text-sm leading-relaxed whitespace-pre-wrap">
                {String(item.description)}
              </div>
            )}

            {Array.isArray(specs) && specs.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                  Specifications / Salient Characteristics
                </div>
                <ul className="list-disc list-inside space-y-1 ml-1">
                  {specs.map((s: any, i: number) => (
                    <li key={i} className="text-sm leading-relaxed">
                      {String(s)}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {/* Backwards compat: in case the model returned a single string */}
            {typeof specs === "string" && specs.trim() && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                  Specifications
                </div>
                <div className="text-sm leading-relaxed whitespace-pre-wrap">{specs}</div>
              </div>
            )}

            {Array.isArray(salient) && salient.length > 0 && (
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-1.5">
                  Additional Salient Characteristics
                </div>
                <ul className="list-disc list-inside space-y-1 ml-1">
                  {salient.map((s: any, i: number) => (
                    <li key={i} className="text-sm leading-relaxed">
                      {String(s)}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground pt-1">
              {item?.line_item_number && (
                <div>
                  <span className="font-medium">Line Item:</span>{" "}
                  <span className="tabular-nums">{String(item.line_item_number)}</span>
                </div>
              )}
              {item?.unit_price && (
                <div>
                  <span className="font-medium">Unit Price:</span> {String(item.unit_price)}
                </div>
              )}
              {item?.extended_amount && (
                <div>
                  <span className="font-medium">Extended:</span> {String(item.extended_amount)}
                </div>
              )}
              {item?.delivery_schedule && (
                <div>
                  <span className="font-medium">Delivery:</span> {String(item.delivery_schedule)}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function looksLikeHtml(text: string): boolean {
  return /<[a-z][\s\S]*>/i.test(text);
}

function DescriptionBlock({ content, isHtml }: { content: string; isHtml?: boolean }) {
  if (!content) return <p className="text-muted-foreground italic">No description available.</p>;

  const shouldRenderHtml = isHtml ?? looksLikeHtml(content);

  if (shouldRenderHtml) {
    const sanitized = DOMPurify.sanitize(content, {
      ALLOWED_TAGS: ['p', 'br', 'ul', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'strong', 'em', 'u', 'a', 'span', 'div'],
      ALLOWED_ATTR: ['href', 'target', 'rel'],
    });
    return (
      <div
        className="text-foreground text-sm leading-relaxed break-words [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:mb-1 [&_h1]:text-lg [&_h2]:text-base [&_h3]:text-sm [&_h1]:font-bold [&_h2]:font-bold [&_h3]:font-semibold [&_a]:text-primary [&_a]:underline"
        dangerouslySetInnerHTML={{ __html: sanitized }}
      />
    );
  }

  return (
    <p className="text-foreground text-sm leading-relaxed whitespace-pre-wrap break-words">
      {content}
    </p>
  );
}

// Keys that should NOT be shown as collapsible sections
const metaKeys = [
  "title",
  "id",
  "agency",
  "originalOpportunityLink",
  "originalClosingDate",
  "description",
  "analysisJobId",
  "comprehensive_texts",
  "processing_stats",
];

export default function BidSummaryPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;
  const [summary, setSummary] = useState<any>(null);
  const [descriptionHtml, setDescriptionHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isClient, setIsClient] = useState(false);
  const fetchInProgress = useRef(false);
  const [analysisProgress, setAnalysisProgress] = useState<AnalysisProgress | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionError, setSubmissionError] = useState<string | null>(null);

  // Chat state
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    { role: "agent", content: "How may I help you? What questions do you have about this contract?" }
  ]);
  const [chatInput, setChatInput] = useState("");
  const [isSendingMessage, setIsSendingMessage] = useState(false);
  const [totalContext, setTotalContext] = useState<{ summary: any; chatHistory: ChatMessage[] } | null>(null);

  useEffect(() => {
    setIsClient(true);
  }, []);

  useEffect(() => {
    if (summary) {
      setTotalContext({ summary, chatHistory: chatMessages });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summary]);

  useEffect(() => {
    if (!isClient || !id) return;
    if (fetchInProgress.current) return;
    fetchInProgress.current = true;

    // 1. Check for completed summary in localStorage
    const savedData = localStorage.getItem(`summary-${id}`);
    if (savedData) {
      try {
        const cached = JSON.parse(savedData);
        if (cached?.id === id && (cached.analysisJobId || Object.keys(cached).some((key) => !metaKeys.includes(key)))) {
          setSummary(cached);
          if (cached.description) setDescriptionHtml(cached.description);
          setLoading(false);
          fetchInProgress.current = false;
          return;
        }
      } catch {
        // Refetch when a saved summary cannot be read.
      }
      localStorage.removeItem(`summary-${id}`);
    }

    // Fetch the listing description via proxy and return it as HTML string
    const fetchDescription = async (opportunity: SamGovOpportunity): Promise<string | null> => {
      if (!opportunity.description) return null;
      if (!/^https?:\/\//i.test(opportunity.description)) return opportunity.description;
      try {
        const proxyUrl = `/api/sam-gov/proxy-description?url=${encodeURIComponent(opportunity.description)}`;
        const descRes = await fetch(proxyUrl);
        if (!descRes.ok) return null;
        const { content } = await descRes.json();
        return content || null;
      } catch {
        return null;
      }
    };

    // Helper: save completed summary and clean up job entry
    const handleAnalysisComplete = async (aiSummary: any, opportunity: SamGovOpportunity) => {
      const descHtml = await fetchDescription(opportunity);
      // Preserve the jobId on the summary so the chatbot can later ask the
      // backend to load the full per-document comprehensive_texts.
      let preservedJobId: string | undefined;
      try {
        const raw = localStorage.getItem(`analysis-job-${id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.jobId === "string") {
            preservedJobId = parsed.jobId;
          }
        }
      } catch {
        // ignore
      }
      const finalSummary: Record<string, any> = {
        ...aiSummary,
        title: opportunity.title,
        id: opportunity.id,
        agency: opportunity.department || "N/A",
        originalOpportunityLink: opportunity.link,
        originalClosingDate: opportunity.closingDate,
      };
      if (preservedJobId) {
        finalSummary.analysisJobId = preservedJobId;
      }
      if (descHtml) {
        finalSummary.description = descHtml;
        setDescriptionHtml(descHtml);
      }
      setSummary(finalSummary);
      localStorage.removeItem(`analysis-job-${id}`);
      if (!localStorage.getItem(`summary-${id}`)) {
        localStorage.setItem(`summary-${id}`, JSON.stringify(finalSummary));
      }
    };

    // Helper: start a fresh analysis job. `force=true` bypasses the backend's
    // opportunity_id → existing-job cache (used by the Reanalyze button).
    const startNewAnalysis = async (opportunity: SamGovOpportunity, force = false) => {
      const urls = samGovAttachmentUrls(opportunity.resourceLinks);
      setAnalysisProgress({
        status: 'pending',
        progress: 'Starting analysis...',
        totalDocuments: urls.length,
        processedDocuments: 0,
      });
      const { result: aiSummary } = await fetchAnalyzedContractSummaryAsync(
        urls,
        (progress) => setAnalysisProgress(progress),
        (jobId) => {
          localStorage.setItem(`analysis-job-${id}`, JSON.stringify({
            jobId,
            startedAt: Date.now(),
          }));
        },
        opportunity.id,
        force,
      );
      setAnalysisProgress(null);
      if (aiSummary) {
        await handleAnalysisComplete(aiSummary, opportunity);
      } else {
        localStorage.removeItem(`analysis-job-${id}`);
        throw new Error("Failed to generate AI summary.");
      }
    };

    const fetchData = async () => {
      setLoading(true);
      try {
        // Use the by-id route so we get the cache-then-SAM.gov-direct fallback,
        // not the 2000-row list lookup that misses anything not in the window.
        const response = await fetch(`/api/sam-gov/opportunity/${id}`);
        if (!response.ok) {
          const err = await response.json();
          throw new Error(err.error || "Failed to fetch opportunity.");
        }
        const opportunity: SamGovOpportunity = await response.json();
        if (!opportunity) throw new Error("Opportunity not found.");

        if (samGovAttachmentUrls(opportunity.resourceLinks).length === 0) {
          const descHtml = await fetchDescription(opportunity);
          const content = descHtml || "No description available.";

          setDescriptionHtml(content);
          const noDocSummary = {
            title: opportunity.title,
            id: opportunity.id,
            agency: opportunity.department || "N/A",
            originalOpportunityLink: opportunity.link,
            originalClosingDate: opportunity.closingDate,
            description: content,
          };
          setSummary(noDocSummary);
        } else {
          // 2. Check for an in-progress job we can resume
          const savedJob = localStorage.getItem(`analysis-job-${id}`);
          if (savedJob) {
            try {
              const { jobId, startedAt } = JSON.parse(savedJob);
              const ageMs = Date.now() - (startedAt || 0);
              if (jobId && ageMs < 15 * 60 * 1000) {
                // Job is less than 15 minutes old — try to resume polling
                setAnalysisProgress({
                  status: 'analyzing',
                  progress: 'Reconnecting to analysis job...',
                  totalDocuments: samGovAttachmentUrls(opportunity.resourceLinks).length,
                  processedDocuments: 0,
                });
                const pollResult = await pollExistingJob(
                  jobId,
                  (progress) => setAnalysisProgress(progress),
                );
                setAnalysisProgress(null);
                if (pollResult.notFound) {
                  // Job was lost (server restarted) — start fresh
                  localStorage.removeItem(`analysis-job-${id}`);
                  await startNewAnalysis(opportunity);
                } else if (pollResult.result) {
                  await handleAnalysisComplete(pollResult.result, opportunity);
                } else {
                  localStorage.removeItem(`analysis-job-${id}`);
                  throw new Error("Analysis job failed on resume.");
                }
                return;
              }
            } catch {
              // Corrupt localStorage entry — ignore and start fresh
            }
            localStorage.removeItem(`analysis-job-${id}`);
          }

          // 3. No existing job — start new analysis
          await startNewAnalysis(opportunity);
        }
      } catch (err: any) {
        console.error(err);
        setError(err.message || "Unexpected error");
      } finally {
        setLoading(false);
        fetchInProgress.current = false;
      }
    };

    fetchData();
  }, [id, isClient]);

  const handleStartBiddingProcess = () => {
    if (!summary || !isClient) return;
    setIsSubmitting(true);
    setSubmissionError(null);

    try {
      const existingBidsString = localStorage.getItem("ongoingBids");
      let existingBids: OngoingBid[] = [];
      if (existingBidsString) {
        try {
          existingBids = JSON.parse(existingBidsString);
          if (!Array.isArray(existingBids)) existingBids = [];
        } catch {
          localStorage.removeItem("ongoingBids");
        }
      }

      const bidIndex = existingBids.findIndex((b) => b.id === id);
      if (bidIndex !== -1) {
        existingBids[bidIndex].status = "Drafting";
      } else {
        existingBids.push({
          id: summary.id,
          title: summary.title,
          agency: summary.agency,
          status: "Drafting",
          deadline: summary.originalClosingDate || "N/A",
          source: "SAM.gov",
          linkToOpportunity:
            summary.originalOpportunityLink || `/sam-gov/${summary.id}`,
        });
      }

      localStorage.setItem("ongoingBids", JSON.stringify(existingBids));
    } catch (err: any) {
      console.error(err);
      setSubmissionError(err.message || "Failed to start bid.");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleProceedToQuoteRequest = () => {
    handleStartBiddingProcess();

    const existingBidsString = localStorage.getItem("ongoingBids");
    let existingBids: OngoingBid[] = [];
    if (existingBidsString) {
      try {
        existingBids = JSON.parse(existingBidsString);
      } catch {
        localStorage.removeItem("ongoingBids");
      }
    }
    const bidIndex = existingBids.findIndex((b) => b.id === summary.id);
    if (bidIndex !== -1) {
      existingBids[bidIndex].status = "RFQs Sent";
    } else {
      existingBids.push({
        id: summary.id,
        title: summary.title,
        agency: summary.agency,
        status: "RFQs Sent",
        deadline: summary.originalClosingDate || "N/A",
        source: "SAM.gov",
        linkToOpportunity:
          summary.originalOpportunityLink || `/sam-gov/${summary.id}`,
      });
    }

    localStorage.setItem("ongoingBids", JSON.stringify(existingBids));
    localStorage.setItem("summary", JSON.stringify(summary));
    router.push(`/rfq/${summary.id}`);
  };

  const [isReanalyzing, setIsReanalyzing] = useState(false);

  const handleReanalyze = async () => {
    if (!summary || isReanalyzing) return;
    const ok = typeof window !== "undefined"
      ? window.confirm(
          "Re-analyze this solicitation from scratch?\n\n" +
          "This will create a fresh vector store, re-extract every section, " +
          "and replace the current summary. It costs roughly $0.25 in OpenAI charges " +
          "and takes about a minute."
        )
      : true;
    if (!ok) return;

    setIsReanalyzing(true);
    try {
      // Wipe both caches so the new analysis takes the slow path.
      localStorage.removeItem(`summary-${id}`);
      localStorage.removeItem(`analysis-job-${id}`);

      // Refetch the opportunity for its resourceLinks.
      const oppRes = await fetch(`/api/sam-gov/opportunity/${id}`);
      if (!oppRes.ok) {
        const err = await oppRes.json().catch(() => ({}));
        throw new Error(err.error || "Could not refetch opportunity for reanalysis.");
      }
      const opportunity: SamGovOpportunity = await oppRes.json();
      const urls = samGovAttachmentUrls(opportunity?.resourceLinks);
      if (!urls.length) {
        throw new Error("Opportunity has no attachments to reanalyze.");
      }

      setSummary(null);
      setAnalysisProgress({
        status: "pending",
        progress: "Starting reanalysis...",
        totalDocuments: urls.length,
        processedDocuments: 0,
      });
      setLoading(true);

      const { result: aiSummary, jobId: newJobId } = await fetchAnalyzedContractSummaryAsync(
        urls,
        (progress) => setAnalysisProgress(progress),
        (jobId) => {
          localStorage.setItem(`analysis-job-${id}`, JSON.stringify({
            jobId,
            startedAt: Date.now(),
          }));
        },
        opportunity.id,
        true,                              // force = true
      );

      setAnalysisProgress(null);
      if (!aiSummary) {
        throw new Error("Reanalysis returned no summary.");
      }

      const finalSummary: Record<string, any> = {
        ...aiSummary,
        title: opportunity.title,
        id: opportunity.id,
        agency: opportunity.department || "N/A",
        originalOpportunityLink: opportunity.link,
        originalClosingDate: opportunity.closingDate,
        analysisJobId: newJobId,
      };
      // Carry forward the original description HTML — reanalysis only refreshes
      // the structured summary, not the SAM.gov listing description.
      if (descriptionHtml) {
        finalSummary.description = descriptionHtml;
      }

      setSummary(finalSummary);
      localStorage.removeItem(`analysis-job-${id}`);
      localStorage.setItem(`summary-${id}`, JSON.stringify(finalSummary));
    } catch (err: any) {
      console.error("Reanalyze failed:", err);
      setError(err?.message || "Failed to reanalyze.");
    } finally {
      setIsReanalyzing(false);
      setLoading(false);
    }
  };

  const handleSendMessage = async () => {
    if (!chatInput.trim() || isSendingMessage) return;

    const userMessage: ChatMessage = { role: "user", content: chatInput.trim() };
    const updatedMessages = [...chatMessages, userMessage];
    setChatMessages(updatedMessages);
    setChatInput("");
    setIsSendingMessage(true);

    setTotalContext({ summary, chatHistory: updatedMessages });

    // Pull the analysis job id so the backend can look up the full per-document
    // comprehensive_texts and ground its answers in the actual document content,
    // not just the structured summary. Prefer the id stored on the summary
    // (persists across reloads); fall back to the in-flight job entry.
    let jobId: string | undefined =
      typeof summary?.analysisJobId === "string" ? summary.analysisJobId : undefined;
    if (!jobId) {
      try {
        const raw = localStorage.getItem(`analysis-job-${id}`);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed.jobId === "string") {
            jobId = parsed.jobId;
          }
        }
      } catch {
        // ignore — chatbot will fall back to summary-only context
      }
    }

    try {
      const contextPayload = {
        summary: summary,
        chatHistory: updatedMessages,
        userMessage: userMessage.content,
        jobId,
      };

      const response = await fetch("/api/backend/message-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(contextPayload),
      });

      if (!response.ok) {
        throw new Error("Failed to get response from assistant");
      }

      const data = await response.json();
      const agentMessage: ChatMessage = { role: "agent", content: data.message };
      const messagesWithAgent = [...updatedMessages, agentMessage];
      setChatMessages(messagesWithAgent);

      setTotalContext({ summary, chatHistory: messagesWithAgent });
    } catch (err: any) {
      console.error("Chat error:", err);
      const errorMessage: ChatMessage = { role: "agent", content: "Sorry, I encountered an error. Please try again." };
      const messagesWithError = [...updatedMessages, errorMessage];
      setChatMessages(messagesWithError);

      setTotalContext({ summary, chatHistory: messagesWithError });
    } finally {
      setIsSendingMessage(false);
    }
  };

  const handleKeyPress = (e: { key: string; shiftKey: boolean; preventDefault: () => void }) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      handleSendMessage();
    }
  };

  if (loading) {
    if (analysisProgress) {
      const pct = analysisProgress.totalDocuments > 0
        ? Math.round((analysisProgress.processedDocuments / analysisProgress.totalDocuments) * 100)
        : 0;

      const statusLabel: Record<string, string> = {
        pending: 'Starting...',
        downloading: 'Downloading documents...',
        indexing: 'Indexing documents for retrieval...',
        analyzing: 'Analyzing documents with AI...',
        summarizing: 'Extracting structured summary...',
        completed: 'Done!',
        failed: 'Analysis failed.',
      };

      return (
        <PageMain className="cf-workspace items-center justify-center min-h-[50vh]">
          <div className="w-full max-w-md space-y-4">
            <div className="flex items-center gap-3">
              <FileText className="h-6 w-6 text-primary animate-pulse" />
              <h2 className="text-xl font-semibold">Analyzing Solicitation</h2>
            </div>
            <p className="text-sm text-muted-foreground">
              {statusLabel[analysisProgress.status] || analysisProgress.progress}
            </p>
            <div className="w-full bg-muted rounded-full h-3 overflow-hidden">
              <div
                className="bg-primary h-full rounded-full transition-all duration-500 ease-out"
                style={{
                  width: analysisProgress.status === 'summarizing'
                    ? '90%'
                    : analysisProgress.status === 'indexing'
                      ? '50%'
                      : analysisProgress.status === 'downloading'
                        ? '15%'
                        : `${Math.max(pct, 5)}%`,
                }}
              />
            </div>
            {analysisProgress.status === 'analyzing' && analysisProgress.totalDocuments > 0 && (
              <p className="text-xs text-muted-foreground text-center">
                {analysisProgress.processedDocuments} of {analysisProgress.totalDocuments} documents processed
              </p>
            )}
            <p className="text-xs text-muted-foreground text-center">
              This may take a minute or two. You can leave this page and come back.
            </p>
          </div>
        </PageMain>
      );
    }
    return <Loading />;
  }

  if (error) {
    return (
      <PageMain className="cf-workspace items-center">
        <Alert variant="destructive" className="w-full max-w-lg">
          <Terminal className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
          <Button
            onClick={() => router.back()}
            variant="secondary"
            className="mt-4"
          >
            Go Back
          </Button>
        </Alert>
      </PageMain>
    );
  }

  if (!summary) {
    return (
      <PageMain className="cf-workspace items-center">
        <p>Bid summary could not be loaded.</p>
        <Button
          onClick={() => router.back()}
          variant="secondary"
          className="mt-4"
        >
          Go Back
        </Button>
      </PageMain>
    );
  }

  // Separate meta info from content sections, then sort by the canonical
  // ordering defined in sectionMeta (unknown keys go to the end alphabetically).
  const contentSections = Object.entries(summary)
    .filter(([key]) => !metaKeys.includes(key))
    .sort(([a], [b]) => {
      const oa = sectionMeta[a]?.order ?? 999;
      const ob = sectionMeta[b]?.order ?? 999;
      if (oa !== ob) return oa - ob;
      return a.localeCompare(b);
    });

  return (
    <>
      <PageBand
        eyebrow="SAM.gov"
        title="Contract bid summary"
        lead={summary.title}
        actions={
          <div className="cf-workspace flex flex-wrap gap-2">
            <Button onClick={() => router.back()} variant="outline" size="sm" className="gap-2">
              <ArrowLeft className="h-4 w-4" />
              Back
            </Button>
            {summary?.analysisJobId && (
              <Button
                onClick={handleReanalyze}
                disabled={isReanalyzing}
                variant="outline"
                size="sm"
                className="gap-2"
                title="Wipe the cached summary, rebuild the vector store, and re-extract every section."
              >
                <RefreshCw className={`h-4 w-4 ${isReanalyzing ? "animate-spin" : ""}`} />
                {isReanalyzing ? "Reanalyzing..." : "Reanalyze"}
              </Button>
            )}
          </div>
        }
      />
      <PageMain className="cf-workspace">
      {/* Meta Info Card */}
      <Card className="cf-card">
        <CardContent className="p-5 sm:p-6">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
            {summary.id && (
              <div>
                <span className="text-muted-foreground">Notice ID:</span>
                <span className="ml-2 tabular-nums">{summary.id}</span>
              </div>
            )}
            {summary.agency && (
              <div>
                <span className="text-muted-foreground">Agency:</span>
                <span className="ml-2">{summary.agency}</span>
              </div>
            )}
            {summary.originalClosingDate && (
              <div>
                <span className="text-muted-foreground">Deadline:</span>
                <span className="ml-2 font-semibold text-destructive">{summary.originalClosingDate}</span>
              </div>
            )}
          </div>
          {summary.originalOpportunityLink && (
            <div className="mt-3 pt-3 border-t border-primary/20">
              <a
                href={summary.originalOpportunityLink}
                target="_blank"
                rel="noopener noreferrer"
                className="text-primary hover:underline text-sm"
              >
                View Original Opportunity →
              </a>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Description section (always shown when available) */}
      {descriptionHtml && (
        <Card className="cf-card">
          <CardHeader>
            <CardTitle className="cf-h2 flex items-center gap-2">
              <FileText className="h-5 w-5 text-primary" />
              Description
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="min-w-0 overflow-x-auto"><DescriptionBlock content={descriptionHtml} /></div>
          </CardContent>
        </Card>
      )}

      {/* AI analysis sections */}
      {contentSections.length > 0 && (
        <div className="space-y-4">
          {contentSections.map(([key, value]) => {
            const meta = sectionMeta[key];
            const title = meta?.title ?? formatKey(key);
            const icon = meta?.icon ?? <ClipboardList className="h-5 w-5 text-primary" />;
            const isProducts = key === "product_line_items";
            return (
              <CollapsibleSection
                key={key}
                title={title}
                icon={icon}
                className="cf-card"
                defaultOpen={isProducts}
              >
                <div className="pt-2">
                  {isProducts ? renderProductLineItems(value) : renderValue(value)}
                </div>
              </CollapsibleSection>
            );
          })}
        </div>
      )}

      {/* Chat Interface */}
      <Card className="cf-card">
        <CardHeader className="pb-3">
          <CardTitle className="cf-h2 flex items-center gap-2">
            <MessageCircle className="text-primary h-5 w-5" />
            Contract Assistant
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Messages Container */}
          <div className="min-h-28 max-h-80 overflow-y-auto rounded-lg bg-muted/30 p-4 space-y-4 border">
            {chatMessages.map((msg: ChatMessage, index: number) => (
              <div
                key={index}
                className={`flex gap-3 ${msg.role === "user" ? "flex-row-reverse" : "flex-row"
                  }`}
              >
                <div
                  className={`flex-shrink-0 h-8 w-8 rounded-full flex items-center justify-center ${msg.role === "agent"
                      ? "bg-[var(--cf-cyan)] text-[var(--cf-cyan-ink)]"
                      : "bg-secondary text-secondary-foreground"
                    }`}
                >
                  {msg.role === "agent" ? (
                    <Bot className="h-4 w-4" />
                  ) : (
                    <User className="h-4 w-4" />
                  )}
                </div>
                <div
                  className={`max-w-[75%] rounded-2xl px-4 py-2.5 ${msg.role === "agent"
                      ? "bg-card border shadow-sm"
                      : "bg-[var(--cf-cyan)] text-[var(--cf-cyan-ink)]"
                    }`}
                >
                  <p className="text-sm leading-relaxed">{msg.content}</p>
                </div>
              </div>
            ))}
            {isSendingMessage && (
              <div className="flex gap-3">
                <div className="flex-shrink-0 h-8 w-8 rounded-full bg-[var(--cf-cyan)] text-[var(--cf-cyan-ink)] flex items-center justify-center">
                  <Bot className="h-4 w-4" />
                </div>
                <div className="bg-card border shadow-sm rounded-2xl px-4 py-2.5">
                  <div className="flex gap-1">
                    <span className="h-2 w-2 bg-muted-foreground/50 rounded-full animate-bounce [animation-delay:0ms]"></span>
                    <span className="h-2 w-2 bg-muted-foreground/50 rounded-full animate-bounce [animation-delay:150ms]"></span>
                    <span className="h-2 w-2 bg-muted-foreground/50 rounded-full animate-bounce [animation-delay:300ms]"></span>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Input Area */}
          <div className="flex gap-2">
            <Input
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              onKeyDown={handleKeyPress}
              placeholder="Ask about this contract..."
              disabled={isSendingMessage}
              className="cf-input min-w-0 flex-1"
              aria-label="Ask about this contract"
            />
            <Button aria-label="Send question"
              onClick={handleSendMessage}
              disabled={!chatInput.trim() || isSendingMessage}
              size="icon"
              className="shrink-0"
            >
              <Send className="h-4 w-4" />
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Action Buttons */}
      <div className="flex flex-wrap gap-4 justify-end pt-4">
        <Button asChild size="lg">
          <Link href={"/sam-gov/" + encodeURIComponent(String(id)) + "/quotenegotiation"}>
            <Handshake className="mr-2 h-4 w-4" />
            Quote Negotiation
          </Link>
        </Button>
      </div>

      {submissionError && (
        <Alert variant="destructive">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Error</AlertTitle>
          <AlertDescription>{submissionError}</AlertDescription>
        </Alert>
      )}
      </PageMain>
    </>
  );
}
