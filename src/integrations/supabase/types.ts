export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      account_suspensions: {
        Row: {
          created_at: string
          reason: string
          report_id: string | null
          suspended_by: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          reason: string
          report_id?: string | null
          suspended_by?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          reason?: string
          report_id?: string | null
          suspended_by?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_suspensions_report_id_fkey"
            columns: ["report_id"]
            isOneToOne: false
            referencedRelation: "content_reports"
            referencedColumns: ["id"]
          },
        ]
      }
      booking_invite_emails: {
        Row: {
          booking_id: string
          creator_id: string
          sent_at: string
        }
        Insert: {
          booking_id: string
          creator_id: string
          sent_at?: string
        }
        Update: {
          booking_id?: string
          creator_id?: string
          sent_at?: string
        }
        Relationships: []
      }
      brand_ad_copies: {
        Row: {
          asset_id: string
          booking_id: string
          copy_attempts: number
          created_at: string
          creator_deleted_at: string | null
          creator_id: string | null
          deliverable_id: string
          files: Json
          hold_until: string | null
          known_checked_at: string | null
          last_error: string | null
          media_kind: string
          notice_attempts: number
          notice_reason: string | null
          notice_report_id: string | null
          notice_sent_at: string | null
          purged_at: string | null
          purged_reason: string | null
          sokosauti_brand_user_id: string
          source_paths: string[]
          source_post_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          asset_id: string
          booking_id: string
          copy_attempts?: number
          created_at?: string
          creator_deleted_at?: string | null
          creator_id?: string | null
          deliverable_id: string
          files?: Json
          hold_until?: string | null
          known_checked_at?: string | null
          last_error?: string | null
          media_kind: string
          notice_attempts?: number
          notice_reason?: string | null
          notice_report_id?: string | null
          notice_sent_at?: string | null
          purged_at?: string | null
          purged_reason?: string | null
          sokosauti_brand_user_id: string
          source_paths: string[]
          source_post_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          asset_id?: string
          booking_id?: string
          copy_attempts?: number
          created_at?: string
          creator_deleted_at?: string | null
          creator_id?: string | null
          deliverable_id?: string
          files?: Json
          hold_until?: string | null
          known_checked_at?: string | null
          last_error?: string | null
          media_kind?: string
          notice_attempts?: number
          notice_reason?: string | null
          notice_report_id?: string | null
          notice_sent_at?: string | null
          purged_at?: string | null
          purged_reason?: string | null
          sokosauti_brand_user_id?: string
          source_paths?: string[]
          source_post_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "brand_ad_copies_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      brand_identities: {
        Row: {
          brand_username: string
          business_name: string
          created_at: string
          logo_url: string | null
          sokosauti_brand_user_id: string
          updated_at: string
          user_id: string
        }
        Insert: {
          brand_username: string
          business_name: string
          created_at?: string
          logo_url?: string | null
          sokosauti_brand_user_id: string
          updated_at?: string
          user_id: string
        }
        Update: {
          brand_username?: string
          business_name?: string
          created_at?: string
          logo_url?: string | null
          sokosauti_brand_user_id?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      collab_escrow_state: {
        Row: {
          amount: number | null
          booking_id: string
          booking_status: string | null
          brand_company: string | null
          brand_name: string | null
          campaign_title: string | null
          can_upload_deliverables: boolean
          contract_ref: string | null
          creator_id: string | null
          currency: string | null
          deliverable_state: string | null
          escrow_id: string | null
          escrow_status: string
          funded_at: string | null
          payout_amount: number | null
          payout_failure_reason: string | null
          payout_paid_at: string | null
          payout_receipt: string | null
          payout_status: string | null
          rail: string | null
          raw: Json | null
          receipt_sent_at: string | null
          refunded_at: string | null
          released_at: string | null
          updated_at: string
        }
        Insert: {
          amount?: number | null
          booking_id: string
          booking_status?: string | null
          brand_company?: string | null
          brand_name?: string | null
          campaign_title?: string | null
          can_upload_deliverables?: boolean
          contract_ref?: string | null
          creator_id?: string | null
          currency?: string | null
          deliverable_state?: string | null
          escrow_id?: string | null
          escrow_status: string
          funded_at?: string | null
          payout_amount?: number | null
          payout_failure_reason?: string | null
          payout_paid_at?: string | null
          payout_receipt?: string | null
          payout_status?: string | null
          rail?: string | null
          raw?: Json | null
          receipt_sent_at?: string | null
          refunded_at?: string | null
          released_at?: string | null
          updated_at?: string
        }
        Update: {
          amount?: number | null
          booking_id?: string
          booking_status?: string | null
          brand_company?: string | null
          brand_name?: string | null
          campaign_title?: string | null
          can_upload_deliverables?: boolean
          contract_ref?: string | null
          creator_id?: string | null
          currency?: string | null
          deliverable_state?: string | null
          escrow_id?: string | null
          escrow_status?: string
          funded_at?: string | null
          payout_amount?: number | null
          payout_failure_reason?: string | null
          payout_paid_at?: string | null
          payout_receipt?: string | null
          payout_status?: string | null
          rail?: string | null
          raw?: Json | null
          receipt_sent_at?: string | null
          refunded_at?: string | null
          released_at?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      comment_likes: {
        Row: {
          comment_id: string
          created_at: string
          user_id: string
        }
        Insert: {
          comment_id: string
          created_at?: string
          user_id: string
        }
        Update: {
          comment_id?: string
          created_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comment_likes_comment_id_fkey"
            columns: ["comment_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
        ]
      }
      comments: {
        Row: {
          body: string
          created_at: string
          id: string
          parent_id: string | null
          post_id: string
          user_id: string
        }
        Insert: {
          body: string
          created_at?: string
          id?: string
          parent_id?: string | null
          post_id: string
          user_id: string
        }
        Update: {
          body?: string
          created_at?: string
          id?: string
          parent_id?: string | null
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "comments_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "comments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "comments_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      content_reports: {
        Row: {
          action_taken: string | null
          admin_note: string | null
          authority_reference: string | null
          created_at: string
          details: string | null
          evidence_copies: string[]
          evidence_paths: string[]
          history: Json
          id: string
          notified_at: string | null
          pending_files: string[]
          reason: string
          reporter_id: string | null
          reviewed_at: string | null
          reviewed_by: string | null
          snapshot: Json
          status: string
          takedown_started_at: string | null
          target_id: string | null
          target_owner_id: string | null
          target_type: string
          working_token: string | null
          working_until: string | null
        }
        Insert: {
          action_taken?: string | null
          admin_note?: string | null
          authority_reference?: string | null
          created_at?: string
          details?: string | null
          evidence_copies?: string[]
          evidence_paths?: string[]
          history?: Json
          id?: string
          notified_at?: string | null
          pending_files?: string[]
          reason: string
          reporter_id?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          snapshot?: Json
          status?: string
          takedown_started_at?: string | null
          target_id?: string | null
          target_owner_id?: string | null
          target_type: string
          working_token?: string | null
          working_until?: string | null
        }
        Update: {
          action_taken?: string | null
          admin_note?: string | null
          authority_reference?: string | null
          created_at?: string
          details?: string | null
          evidence_copies?: string[]
          evidence_paths?: string[]
          history?: Json
          id?: string
          notified_at?: string | null
          pending_files?: string[]
          reason?: string
          reporter_id?: string | null
          reviewed_at?: string | null
          reviewed_by?: string | null
          snapshot?: Json
          status?: string
          takedown_started_at?: string | null
          target_id?: string | null
          target_owner_id?: string | null
          target_type?: string
          working_token?: string | null
          working_until?: string | null
        }
        Relationships: []
      }
      conversation_participants: {
        Row: {
          conversation_id: string
          joined_at: string
          last_read_at: string
          user_id: string
        }
        Insert: {
          conversation_id: string
          joined_at?: string
          last_read_at?: string
          user_id: string
        }
        Update: {
          conversation_id?: string
          joined_at?: string
          last_read_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "conversation_participants_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      conversations: {
        Row: {
          avatar_url: string | null
          created_at: string
          created_by: string
          id: string
          is_group: boolean
          last_message_at: string
          title: string | null
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          created_by: string
          id?: string
          is_group?: boolean
          last_message_at?: string
          title?: string | null
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          created_by?: string
          id?: string
          is_group?: boolean
          last_message_at?: string
          title?: string | null
        }
        Relationships: []
      }
      cron_runs: {
        Row: {
          last_run_at: string
          name: string
        }
        Insert: {
          last_run_at?: string
          name: string
        }
        Update: {
          last_run_at?: string
          name?: string
        }
        Relationships: []
      }
      directory_sync_log: {
        Row: {
          attempt: number
          creator_id: string | null
          error: string | null
          event: string
          id: string
          response_body: string | null
          sent_at: string
          status_code: number | null
        }
        Insert: {
          attempt?: number
          creator_id?: string | null
          error?: string | null
          event: string
          id?: string
          response_body?: string | null
          sent_at?: string
          status_code?: number | null
        }
        Update: {
          attempt?: number
          creator_id?: string | null
          error?: string | null
          event?: string
          id?: string
          response_body?: string | null
          sent_at?: string
          status_code?: number | null
        }
        Relationships: []
      }
      email_send_log: {
        Row: {
          created_at: string
          error_message: string | null
          id: string
          message_id: string | null
          metadata: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Insert: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email: string
          status: string
          template_name: string
        }
        Update: {
          created_at?: string
          error_message?: string | null
          id?: string
          message_id?: string | null
          metadata?: Json | null
          recipient_email?: string
          status?: string
          template_name?: string
        }
        Relationships: []
      }
      email_send_state: {
        Row: {
          auth_email_ttl_minutes: number
          batch_size: number
          id: number
          retry_after_until: string | null
          send_delay_ms: number
          transactional_email_ttl_minutes: number
          updated_at: string
        }
        Insert: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Update: {
          auth_email_ttl_minutes?: number
          batch_size?: number
          id?: number
          retry_after_until?: string | null
          send_delay_ms?: number
          transactional_email_ttl_minutes?: number
          updated_at?: string
        }
        Relationships: []
      }
      email_unsubscribe_tokens: {
        Row: {
          created_at: string
          email: string
          id: string
          token: string
          used_at: string | null
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          token: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          token?: string
          used_at?: string | null
        }
        Relationships: []
      }
      follows: {
        Row: {
          created_at: string
          follower_id: string
          following_id: string
        }
        Insert: {
          created_at?: string
          follower_id: string
          following_id: string
        }
        Update: {
          created_at?: string
          follower_id?: string
          following_id?: string
        }
        Relationships: []
      }
      likes: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "likes_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      messages: {
        Row: {
          body: string
          conversation_id: string
          created_at: string
          external_id: string | null
          id: string
          sender_id: string
        }
        Insert: {
          body: string
          conversation_id: string
          created_at?: string
          external_id?: string | null
          id?: string
          sender_id: string
        }
        Update: {
          body?: string
          conversation_id?: string
          created_at?: string
          external_id?: string | null
          id?: string
          sender_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey"
            columns: ["conversation_id"]
            isOneToOne: false
            referencedRelation: "conversations"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          actor_id: string | null
          body: string | null
          created_at: string
          id: string
          post_id: string | null
          read: boolean
          type: string
          user_id: string
        }
        Insert: {
          actor_id?: string | null
          body?: string | null
          created_at?: string
          id?: string
          post_id?: string | null
          read?: boolean
          type: string
          user_id: string
        }
        Update: {
          actor_id?: string | null
          body?: string | null
          created_at?: string
          id?: string
          post_id?: string | null
          read?: boolean
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_fulfillments: {
        Row: {
          amount_minor: number | null
          created_at: string
          currency: string | null
          details: Json
          event: string | null
          provider: string
          purpose: string
          reference: string
          source: string
          user_id: string | null
        }
        Insert: {
          amount_minor?: number | null
          created_at?: string
          currency?: string | null
          details?: Json
          event?: string | null
          provider?: string
          purpose: string
          reference: string
          source: string
          user_id?: string | null
        }
        Update: {
          amount_minor?: number | null
          created_at?: string
          currency?: string | null
          details?: Json
          event?: string | null
          provider?: string
          purpose?: string
          reference?: string
          source?: string
          user_id?: string | null
        }
        Relationships: []
      }
      payout_email_sync: {
        Row: {
          creator_id: string
          email: string
          synced_at: string
        }
        Insert: {
          creator_id: string
          email: string
          synced_at?: string
        }
        Update: {
          creator_id?: string
          email?: string
          synced_at?: string
        }
        Relationships: []
      }
      paystack_events: {
        Row: {
          customer_code: string | null
          event: string
          id: string
          payload: Json
          received_at: string
          reference: string | null
          source: string
          subscription_code: string | null
        }
        Insert: {
          customer_code?: string | null
          event: string
          id?: string
          payload: Json
          received_at?: string
          reference?: string | null
          source: string
          subscription_code?: string | null
        }
        Update: {
          customer_code?: string | null
          event?: string
          id?: string
          payload?: Json
          received_at?: string
          reference?: string | null
          source?: string
          subscription_code?: string | null
        }
        Relationships: []
      }
      paystack_plans: {
        Row: {
          amount_minor: number
          billing: string
          created_at: string | null
          currency: string
          id: string
          interval: string
          mode: string
          name: string
          plan: string
          plan_code: string
        }
        Insert: {
          amount_minor: number
          billing: string
          created_at?: string | null
          currency: string
          id?: string
          interval: string
          mode: string
          name: string
          plan: string
          plan_code: string
        }
        Update: {
          amount_minor?: number
          billing?: string
          created_at?: string | null
          currency?: string
          id?: string
          interval?: string
          mode?: string
          name?: string
          plan?: string
          plan_code?: string
        }
        Relationships: []
      }
      post_anon_views: {
        Row: {
          anon_key: string
          created_at: string
          post_id: string
        }
        Insert: {
          anon_key: string
          created_at?: string
          post_id: string
        }
        Update: {
          anon_key?: string
          created_at?: string
          post_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_anon_views_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      post_bookings: {
        Row: {
          attempts: number
          booking_id: string
          booking_state: string
          brand_logo_url: string | null
          brand_name: string | null
          brand_user_id: string | null
          brand_username: string | null
          campaign_code: string
          content_type: string
          created_at: string
          creator_id: string
          deliverable_id: string | null
          delivered_at: string | null
          delivery_status: string
          ends_at: string | null
          files: string[]
          files_by_role: Json
          files_released_at: string | null
          last_error: string | null
          live_media_changed_at: string | null
          notice_attempts: number
          notice_sent_at: string | null
          paid_at: string | null
          post_id: string
          removed_at: string | null
          removed_reason: string | null
          review_status: string
          reviewed_at: string | null
          updated_at: string
          verified_at: string
        }
        Insert: {
          attempts?: number
          booking_id: string
          booking_state?: string
          brand_logo_url?: string | null
          brand_name?: string | null
          brand_user_id?: string | null
          brand_username?: string | null
          campaign_code: string
          content_type: string
          created_at?: string
          creator_id: string
          deliverable_id?: string | null
          delivered_at?: string | null
          delivery_status?: string
          ends_at?: string | null
          files: string[]
          files_by_role: Json
          files_released_at?: string | null
          last_error?: string | null
          live_media_changed_at?: string | null
          notice_attempts?: number
          notice_sent_at?: string | null
          paid_at?: string | null
          post_id: string
          removed_at?: string | null
          removed_reason?: string | null
          review_status?: string
          reviewed_at?: string | null
          updated_at?: string
          verified_at?: string
        }
        Update: {
          attempts?: number
          booking_id?: string
          booking_state?: string
          brand_logo_url?: string | null
          brand_name?: string | null
          brand_user_id?: string | null
          brand_username?: string | null
          campaign_code?: string
          content_type?: string
          created_at?: string
          creator_id?: string
          deliverable_id?: string | null
          delivered_at?: string | null
          delivery_status?: string
          ends_at?: string | null
          files?: string[]
          files_by_role?: Json
          files_released_at?: string | null
          last_error?: string | null
          live_media_changed_at?: string | null
          notice_attempts?: number
          notice_sent_at?: string | null
          paid_at?: string | null
          post_id?: string
          removed_at?: string | null
          removed_reason?: string | null
          review_status?: string
          reviewed_at?: string | null
          updated_at?: string
          verified_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_bookings_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      post_views: {
        Row: {
          created_at: string
          post_id: string
          viewer_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          viewer_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          viewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "post_views_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      posts: {
        Row: {
          caption: string | null
          caption_edited_at: string | null
          category: string | null
          collab_brand: string | null
          cover_url: string
          created_at: string
          creator_id: string
          duration_ms: number | null
          id: string
          industry: string | null
          is_hd: boolean
          media_height: number | null
          media_url: string | null
          media_width: number | null
          slides: string[]
          title: string
          trailer_url: string | null
          type: string
          video_normalized: boolean
          views: number
          watch_completions: number
          watch_ms: number
          watch_sessions: number
          watch_skips: number
        }
        Insert: {
          caption?: string | null
          caption_edited_at?: string | null
          category?: string | null
          collab_brand?: string | null
          cover_url: string
          created_at?: string
          creator_id: string
          duration_ms?: number | null
          id?: string
          industry?: string | null
          is_hd?: boolean
          media_height?: number | null
          media_url?: string | null
          media_width?: number | null
          slides?: string[]
          title: string
          trailer_url?: string | null
          type: string
          video_normalized?: boolean
          views?: number
          watch_completions?: number
          watch_ms?: number
          watch_sessions?: number
          watch_skips?: number
        }
        Update: {
          caption?: string | null
          caption_edited_at?: string | null
          category?: string | null
          collab_brand?: string | null
          cover_url?: string
          created_at?: string
          creator_id?: string
          duration_ms?: number | null
          id?: string
          industry?: string | null
          is_hd?: boolean
          media_height?: number | null
          media_url?: string | null
          media_width?: number | null
          slides?: string[]
          title?: string
          trailer_url?: string | null
          type?: string
          video_normalized?: boolean
          views?: number
          watch_completions?: number
          watch_ms?: number
          watch_sessions?: number
          watch_skips?: number
        }
        Relationships: [
          {
            foreignKeyName: "posts_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      premium_grants: {
        Row: {
          amount_cents: number | null
          cancelled_at: string | null
          created_at: string
          creator_id: string
          currency: string | null
          expires_at: string
          grant_type: string
          granted_at: string
          id: string
          is_active: boolean
          paystack_reference: string | null
        }
        Insert: {
          amount_cents?: number | null
          cancelled_at?: string | null
          created_at?: string
          creator_id: string
          currency?: string | null
          expires_at: string
          grant_type: string
          granted_at?: string
          id?: string
          is_active?: boolean
          paystack_reference?: string | null
        }
        Update: {
          amount_cents?: number | null
          cancelled_at?: string | null
          created_at?: string
          creator_id?: string
          currency?: string | null
          expires_at?: string
          grant_type?: string
          granted_at?: string
          id?: string
          is_active?: boolean
          paystack_reference?: string | null
        }
        Relationships: []
      }
      premium_subscription_secrets: {
        Row: {
          environment: string
          paystack_authorization_code: string | null
          updated_at: string
          user_id: string
        }
        Insert: {
          environment?: string
          paystack_authorization_code?: string | null
          updated_at?: string
          user_id: string
        }
        Update: {
          environment?: string
          paystack_authorization_code?: string | null
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      premium_subscriptions: {
        Row: {
          amount_paid: number | null
          auto_renew: boolean
          billing_interval: string | null
          cancel_at_period_end: boolean
          created_at: string
          currency: string | null
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          expires_at: string | null
          id: string
          last_payment_reference: string | null
          payment_channel: string | null
          payment_failed_at: string | null
          payment_method: string | null
          paystack_card_brand: string | null
          paystack_card_last4: string | null
          paystack_customer_code: string | null
          paystack_email_token: string | null
          paystack_next_payment_date: string | null
          paystack_plan_code: string | null
          paystack_subscription_code: string | null
          pending_billing: string | null
          pending_effective_at: string | null
          pending_plan: string | null
          pending_requested_at: string | null
          plan: string
          previous_plan: string | null
          previous_plan_ended_at: string | null
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        Insert: {
          amount_paid?: number | null
          auto_renew?: boolean
          billing_interval?: string | null
          cancel_at_period_end?: boolean
          created_at?: string
          currency?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          expires_at?: string | null
          id?: string
          last_payment_reference?: string | null
          payment_channel?: string | null
          payment_failed_at?: string | null
          payment_method?: string | null
          paystack_card_brand?: string | null
          paystack_card_last4?: string | null
          paystack_customer_code?: string | null
          paystack_email_token?: string | null
          paystack_next_payment_date?: string | null
          paystack_plan_code?: string | null
          paystack_subscription_code?: string | null
          pending_billing?: string | null
          pending_effective_at?: string | null
          pending_plan?: string | null
          pending_requested_at?: string | null
          plan?: string
          previous_plan?: string | null
          previous_plan_ended_at?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id: string
        }
        Update: {
          amount_paid?: number | null
          auto_renew?: boolean
          billing_interval?: string | null
          cancel_at_period_end?: boolean
          created_at?: string
          currency?: string | null
          current_period_end?: string | null
          current_period_start?: string | null
          environment?: string
          expires_at?: string | null
          id?: string
          last_payment_reference?: string | null
          payment_channel?: string | null
          payment_failed_at?: string | null
          payment_method?: string | null
          paystack_card_brand?: string | null
          paystack_card_last4?: string | null
          paystack_customer_code?: string | null
          paystack_email_token?: string | null
          paystack_next_payment_date?: string | null
          paystack_plan_code?: string | null
          paystack_subscription_code?: string | null
          pending_billing?: string | null
          pending_effective_at?: string | null
          pending_plan?: string | null
          pending_requested_at?: string | null
          plan?: string
          previous_plan?: string | null
          previous_plan_ended_at?: string | null
          started_at?: string | null
          status?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: []
      }
      profiles: {
        Row: {
          accepted_privacy_at: string | null
          accepted_terms_at: string | null
          availability_status: string
          avatar_url: string | null
          billing_email: string | null
          bio: string | null
          categories: string[] | null
          city: string | null
          cover_url: string | null
          created_at: string
          disabled: boolean
          display_name: string
          handle: string
          handle_updated_at: string | null
          id: string
          is_premium: boolean
          languages: string[] | null
          niche: string | null
          notif_comments: boolean
          notif_follows: boolean
          notif_likes: boolean
          premium_expires_at: string | null
          rate_photo: number | null
          rate_reel: number | null
          rate_video: number | null
          region: string | null
          tier: string
          updated_at: string
          verification_requested_at: string | null
          verification_status: string
          verified: boolean
          verified_at: string | null
          x_followers: number | null
          x_handle: string | null
        }
        Insert: {
          accepted_privacy_at?: string | null
          accepted_terms_at?: string | null
          availability_status?: string
          avatar_url?: string | null
          billing_email?: string | null
          bio?: string | null
          categories?: string[] | null
          city?: string | null
          cover_url?: string | null
          created_at?: string
          disabled?: boolean
          display_name: string
          handle: string
          handle_updated_at?: string | null
          id: string
          is_premium?: boolean
          languages?: string[] | null
          niche?: string | null
          notif_comments?: boolean
          notif_follows?: boolean
          notif_likes?: boolean
          premium_expires_at?: string | null
          rate_photo?: number | null
          rate_reel?: number | null
          rate_video?: number | null
          region?: string | null
          tier?: string
          updated_at?: string
          verification_requested_at?: string | null
          verification_status?: string
          verified?: boolean
          verified_at?: string | null
          x_followers?: number | null
          x_handle?: string | null
        }
        Update: {
          accepted_privacy_at?: string | null
          accepted_terms_at?: string | null
          availability_status?: string
          avatar_url?: string | null
          billing_email?: string | null
          bio?: string | null
          categories?: string[] | null
          city?: string | null
          cover_url?: string | null
          created_at?: string
          disabled?: boolean
          display_name?: string
          handle?: string
          handle_updated_at?: string | null
          id?: string
          is_premium?: boolean
          languages?: string[] | null
          niche?: string | null
          notif_comments?: boolean
          notif_follows?: boolean
          notif_likes?: boolean
          premium_expires_at?: string | null
          rate_photo?: number | null
          rate_reel?: number | null
          rate_video?: number | null
          region?: string | null
          tier?: string
          updated_at?: string
          verification_requested_at?: string | null
          verification_status?: string
          verified?: boolean
          verified_at?: string | null
          x_followers?: number | null
          x_handle?: string | null
        }
        Relationships: []
      }
      promo_redemptions: {
        Row: {
          code: string
          id: string
          redeemed_at: string
          user_id: string
        }
        Insert: {
          code: string
          id?: string
          redeemed_at?: string
          user_id: string
        }
        Update: {
          code?: string
          id?: string
          redeemed_at?: string
          user_id?: string
        }
        Relationships: []
      }
      saves: {
        Row: {
          created_at: string
          post_id: string
          user_id: string
        }
        Insert: {
          created_at?: string
          post_id: string
          user_id: string
        }
        Update: {
          created_at?: string
          post_id?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "saves_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: false
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      sign_in_attempts: {
        Row: {
          created_at: string
          id: string
          ip_hash: string
          subject_hash: string
          succeeded: boolean
        }
        Insert: {
          created_at?: string
          id?: string
          ip_hash: string
          subject_hash: string
          succeeded?: boolean
        }
        Update: {
          created_at?: string
          id?: string
          ip_hash?: string
          subject_hash?: string
          succeeded?: boolean
        }
        Relationships: []
      }
      storage_cleanup_queue: {
        Row: {
          attempts: number
          bucket_id: string
          id: string
          last_error: string | null
          next_attempt_at: string
          path: string
          queued_at: string
        }
        Insert: {
          attempts?: number
          bucket_id: string
          id?: string
          last_error?: string | null
          next_attempt_at?: string
          path: string
          queued_at?: string
        }
        Update: {
          attempts?: number
          bucket_id?: string
          id?: string
          last_error?: string | null
          next_attempt_at?: string
          path?: string
          queued_at?: string
        }
        Relationships: []
      }
      stories: {
        Row: {
          caption: string | null
          created_at: string
          expires_at: string
          id: string
          media_type: string
          media_url: string
          user_id: string
        }
        Insert: {
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          media_type?: string
          media_url: string
          user_id: string
        }
        Update: {
          caption?: string | null
          created_at?: string
          expires_at?: string
          id?: string
          media_type?: string
          media_url?: string
          user_id?: string
        }
        Relationships: []
      }
      story_views: {
        Row: {
          created_at: string
          story_id: string
          viewer_id: string
        }
        Insert: {
          created_at?: string
          story_id: string
          viewer_id: string
        }
        Update: {
          created_at?: string
          story_id?: string
          viewer_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "story_views_story_id_fkey"
            columns: ["story_id"]
            isOneToOne: false
            referencedRelation: "stories"
            referencedColumns: ["id"]
          },
        ]
      }
      subscriptions: {
        Row: {
          created_at: string
          creator_id: string
          subscriber_id: string
        }
        Insert: {
          created_at?: string
          creator_id: string
          subscriber_id: string
        }
        Update: {
          created_at?: string
          creator_id?: string
          subscriber_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "subscriptions_creator_id_fkey"
            columns: ["creator_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      suppressed_emails: {
        Row: {
          created_at: string
          email: string
          id: string
          metadata: Json | null
          reason: string
        }
        Insert: {
          created_at?: string
          email: string
          id?: string
          metadata?: Json | null
          reason: string
        }
        Update: {
          created_at?: string
          email?: string
          id?: string
          metadata?: Json | null
          reason?: string
        }
        Relationships: []
      }
      sync_request_log: {
        Row: {
          received_at: string
          request_id: string
          route: string
        }
        Insert: {
          received_at?: string
          request_id: string
          route: string
        }
        Update: {
          received_at?: string
          request_id?: string
          route?: string
        }
        Relationships: []
      }
      user_roles: {
        Row: {
          created_at: string
          id: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          role: Database["public"]["Enums"]["app_role"]
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          role?: Database["public"]["Enums"]["app_role"]
          user_id?: string
        }
        Relationships: []
      }
      video_normalization_claims: {
        Row: {
          claim_token: string
          claimed_at: string
          claimed_by: string
          expires_at: string
          post_id: string
          source_duration_ms: number | null
          source_size: number | null
        }
        Insert: {
          claim_token?: string
          claimed_at?: string
          claimed_by: string
          expires_at: string
          post_id: string
          source_duration_ms?: number | null
          source_size?: number | null
        }
        Update: {
          claim_token?: string
          claimed_at?: string
          claimed_by?: string
          expires_at?: string
          post_id?: string
          source_duration_ms?: number | null
          source_size?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "video_normalization_claims_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
      video_normalization_holds: {
        Row: {
          hold_until: string
          post_id: string
          reason: string
          refusals: number
          updated_at: string
        }
        Insert: {
          hold_until: string
          post_id: string
          reason: string
          refusals?: number
          updated_at?: string
        }
        Update: {
          hold_until?: string
          post_id?: string
          reason?: string
          refusals?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "video_normalization_holds_post_id_fkey"
            columns: ["post_id"]
            isOneToOne: true
            referencedRelation: "posts"
            referencedColumns: ["id"]
          },
        ]
      }
    }
    Views: {
      beta50_audit_log: {
        Row: {
          cancelled_at: string | null
          display_name: string | null
          email: string | null
          expires_at: string | null
          grant_id: string | null
          granted_at: string | null
          handle: string | null
          is_active: boolean | null
          redeemed_at: string | null
          redemption_id: string | null
          user_id: string | null
        }
        Relationships: []
      }
    }
    Functions: {
      account_storage_paths: { Args: { _user_id: string }; Returns: string[] }
      activate_paid_grant: {
        Args: {
          _cents: number
          _currency: string
          _ref: string
          _user_id: string
        }
        Returns: string
      }
      append_report_evidence: {
        Args: { _copies: string[]; _not_copied: string[]; _report_id: string }
        Returns: string
      }
      apply_premium_to_profile: { Args: { _user_id: string }; Returns: boolean }
      approved_verified_count: { Args: never; Returns: number }
      beta50_slots_remaining: { Args: never; Returns: number }
      bind_booked_post: {
        Args: {
          p_booking_id: string
          p_brand_logo_url?: string
          p_brand_name?: string
          p_brand_user_id?: string
          p_brand_username?: string
          p_campaign_code: string
          p_content_type: string
          p_creator_id: string
          p_ends_at?: string
          p_post_id: string
          p_slots_left: number
        }
        Returns: Json
      }
      booked_files_held: {
        Args: {
          p_creator: string
          p_deliverable: string
          p_files: string[]
          p_post: string
        }
        Returns: boolean
      }
      booked_release_reason: {
        Args: {
          b: Database["public"]["Tables"]["post_bookings"]["Row"]
          p_now?: string
        }
        Returns: string
      }
      booked_rights_end: {
        Args: { p_approved_at: string; p_paid_at: string }
        Returns: string
      }
      brand_ad_paths_in_use: { Args: { p_names: string[] }; Returns: string[] }
      cancel_premium: { Args: { _user_id: string }; Returns: boolean }
      claim_beta50_slot: { Args: { _user_id: string }; Returns: string }
      claim_report_action: {
        Args: { _report_id: string; _seconds: number; _token: string }
        Returns: string
      }
      create_booked_post: {
        Args: {
          p_booking_id: string
          p_brand_logo_url?: string
          p_brand_name?: string
          p_brand_user_id?: string
          p_brand_username?: string
          p_campaign_code: string
          p_content_type: string
          p_ends_at?: string
          p_post: Json
          p_slots_left: number
        }
        Returns: Json
      }
      creator_deletion_blocker: { Args: { _user_id: string }; Returns: Json }
      delete_brand_copy: { Args: { _user_id: string }; Returns: Json }
      delete_creator_account_data: { Args: { _user_id: string }; Returns: Json }
      detach_account_from_chats: { Args: { _user_id: string }; Returns: Json }
      ensure_premium_row: {
        Args: { _user_id: string }
        Returns: {
          amount_paid: number | null
          auto_renew: boolean
          billing_interval: string | null
          cancel_at_period_end: boolean
          created_at: string
          currency: string | null
          current_period_end: string | null
          current_period_start: string | null
          environment: string
          expires_at: string | null
          id: string
          last_payment_reference: string | null
          payment_channel: string | null
          payment_failed_at: string | null
          payment_method: string | null
          paystack_card_brand: string | null
          paystack_card_last4: string | null
          paystack_customer_code: string | null
          paystack_email_token: string | null
          paystack_next_payment_date: string | null
          paystack_plan_code: string | null
          paystack_subscription_code: string | null
          pending_billing: string | null
          pending_effective_at: string | null
          pending_plan: string | null
          pending_requested_at: string | null
          plan: string
          previous_plan: string | null
          previous_plan_ended_at: string | null
          started_at: string | null
          status: string
          updated_at: string
          user_id: string
        }
        SetofOptions: {
          from: "*"
          to: "premium_subscriptions"
          isOneToOne: true
          isSetofReturn: false
        }
      }
      extend_report_action: {
        Args: { _report_id: string; _seconds: number; _token: string }
        Returns: undefined
      }
      fail_brand_ad_copy: {
        Args: { p_asset: string; p_error: string }
        Returns: string
      }
      finish_brand_ad_copy: {
        Args: { p_asset: string; p_files: Json }
        Returns: string
      }
      frozen_booked_media: { Args: { p_names: string[] }; Returns: string[] }
      has_follow_link: { Args: { _a: string; _b: string }; Returns: boolean }
      has_role: {
        Args: {
          _role: Database["public"]["Enums"]["app_role"]
          _user_id: string
        }
        Returns: boolean
      }
      increment_post_views:
        | { Args: { _post_id: string }; Returns: undefined }
        | { Args: { _anon_key?: string; _post_id: string }; Returns: undefined }
      is_booked_media: { Args: { p_name: string }; Returns: boolean }
      is_conversation_member: {
        Args: { _conversation_id: string; _user_id: string }
        Returns: boolean
      }
      is_handle_available: { Args: { _handle: string }; Returns: boolean }
      is_suspended: { Args: { _user_id: string }; Returns: boolean }
      normalize_staging_path_ok: { Args: { p_name: string }; Returns: boolean }
      paystack_event_keep_payload: { Args: { _payload: Json }; Returns: Json }
      purge_brand_ad_copy: {
        Args: {
          p_asset: string
          p_moderator?: boolean
          p_notice?: string
          p_reason: string
          p_report?: string
        }
        Returns: string[]
      }
      queue_account_storage: { Args: { _user_id: string }; Returns: Json }
      record_post_view: {
        Args: { _anon_key?: string; _post_id: string; _viewer_id?: string }
        Returns: number
      }
      record_report_action: {
        Args: {
          _action: string
          _detail: string
          _moderator: string
          _note: string
          _reference: string
          _report_id: string
        }
        Returns: Json
      }
      record_watch_session: {
        Args: {
          _completed?: boolean
          _duration_ms: number
          _post_id: string
          _watched_ms: number
        }
        Returns: undefined
      }
      redeem_creator_yearly_promo: {
        Args: { _billing: string; _code: string }
        Returns: Json
      }
      release_booked_files: { Args: { p_limit?: number }; Returns: number }
      release_booked_files_detail: { Args: { p_limit?: number }; Returns: Json }
      release_report_action: {
        Args: { _report_id: string; _token: string }
        Returns: undefined
      }
      revoke_user_sessions: { Args: { _user_id: string }; Returns: number }
      settle_my_premium: { Args: never; Returns: Json }
      settle_premium_periods: { Args: { _user_id?: string }; Returns: Json }
      start_brand_ad_copy: {
        Args: {
          p_asset: string
          p_booking: string
          p_brand: string
          p_creator: string
          p_deliverable: string
          p_files: Json
          p_media_kind: string
          p_post: string
          p_sources: string[]
        }
        Returns: Json
      }
      storage_cleanup_token_valid: {
        Args: { _token: string }
        Returns: boolean
      }
    }
    Enums: {
      app_role: "admin" | "moderator" | "user" | "brand"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
        DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] &
        DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R
      }
      ? R
      : never
    : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I
      }
      ? I
      : never
    : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    | keyof DefaultSchema["Tables"]
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U
      }
      ? U
      : never
    : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    | keyof DefaultSchema["Enums"]
    | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    | keyof DefaultSchema["CompositeTypes"]
    | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never

export const Constants = {
  public: {
    Enums: {
      app_role: ["admin", "moderator", "user", "brand"],
    },
  },
} as const
