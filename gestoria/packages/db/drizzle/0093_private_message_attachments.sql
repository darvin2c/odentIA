CREATE TABLE "message_attachment" (
	"message_id" uuid PRIMARY KEY NOT NULL,
	"store_id" uuid NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"filename" text NOT NULL
);
--> statement-breakpoint
ALTER TABLE "message_attachment" ADD CONSTRAINT "message_attachment_store_id_message_id_conversation_message_store_id_id_fk" FOREIGN KEY ("store_id","message_id") REFERENCES "public"."conversation_message"("store_id","id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE message_attachment ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
GRANT SELECT ON message_attachment TO gestoria_app;--> statement-breakpoint
CREATE POLICY message_attachment_store ON message_attachment FOR SELECT TO gestoria_app
  USING (store_id = app_store_id());--> statement-breakpoint
CREATE TRIGGER message_attachment_trash AFTER DELETE ON message_attachment
  FOR EACH ROW EXECUTE FUNCTION note_file_trash('object_key');
