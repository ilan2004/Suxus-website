CREATE TABLE "mcp_connections" (
	"id" serial PRIMARY KEY NOT NULL,
	"staff_id" integer NOT NULL,
	"app_name" text NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"code_challenge" text NOT NULL,
	"code_hash" text,
	"code_expires_at" timestamp with time zone NOT NULL,
	"session_version" integer NOT NULL,
	"refresh_hash" text,
	"prev_refresh_hash" text,
	"refreshed_at" timestamp with time zone,
	"refresh_expires_at" timestamp with time zone,
	"last_used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "mcp_connections" ADD CONSTRAINT "mcp_connections_staff_id_staff_id_fk" FOREIGN KEY ("staff_id") REFERENCES "public"."staff"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "mcp_connections_staff_idx" ON "mcp_connections" USING btree ("staff_id");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_connections_code_idx" ON "mcp_connections" USING btree ("code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_connections_refresh_idx" ON "mcp_connections" USING btree ("refresh_hash");--> statement-breakpoint
CREATE INDEX "mcp_connections_prev_idx" ON "mcp_connections" USING btree ("prev_refresh_hash");