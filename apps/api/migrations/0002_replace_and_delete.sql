ALTER TABLE "documents" ADD COLUMN "similar_to" uuid;--> statement-breakpoint
ALTER TABLE "documents" ADD COLUMN "kept_separate" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "documents" ADD CONSTRAINT "documents_similar_to_documents_id_fk" FOREIGN KEY ("similar_to") REFERENCES "public"."documents"("id") ON DELETE set null ON UPDATE no action;