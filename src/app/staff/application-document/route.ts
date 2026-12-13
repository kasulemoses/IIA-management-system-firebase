import { applicationDocument } from "@/features/applications/review-service";
import { WorkflowError } from "@/lib/staff/error";

/**
 * Streams one application document to a reviewer as raw bytes. The staff
 * member's ID token travels in the Authorization header, so a link alone
 * never opens a document and other sites cannot trigger the request.
 */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/)?.[1] ?? "";
  const body = await request.json().catch(() => ({})) as { id?: unknown; kind?: unknown };
  try {
    const file = await applicationDocument(token, body.id, body.kind);
    return new Response(new Uint8Array(file.bytes), {
      headers: {
        "Content-Type": file.contentType,
        "Content-Disposition": `inline; filename*=UTF-8''${encodeURIComponent(file.name)}`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    if (error instanceof WorkflowError) return Response.json({ message: error.message }, { status: 400 });
    console.error("Document request failed", (error as { code?: string })?.code ?? "unexpected");
    return Response.json({ message: "The service is temporarily unavailable. Please try again." }, { status: 500 });
  }
}
