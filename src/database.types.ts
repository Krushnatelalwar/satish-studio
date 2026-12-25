export type Database = {
  public: {
    Tables: {
      gallery_admins: {
        Row: { user_id: string };
        Insert: { user_id: string };
        Update: { user_id?: string };
        Relationships: [];
      };
      gallery_images: {
        Row: {
          category: string;
          created_at: string;
          id: string;
          status: 'pending' | 'approved' | 'rejected';
          storage_path: string;
          submitted_by: string;
          title: string;
        };
        Insert: {
          category: string;
          created_at?: string;
          id?: string;
          status?: 'pending' | 'approved' | 'rejected';
          storage_path: string;
          submitted_by: string;
          title: string;
        };
        Update: {
          category?: string;
          created_at?: string;
          id?: string;
          status?: 'pending' | 'approved' | 'rejected';
          storage_path?: string;
          submitted_by?: string;
          title?: string;
        };
        Relationships: [];
      };
      gallery_sections: {
        Row: { base_count: number; category: string };
        Insert: { base_count: number; category: string };
        Update: { base_count?: number; category?: string };
        Relationships: [];
      };
    };
    Views: { [_ in never]: never };
    Functions: {
      get_gallery_section_usage: {
        Args: Record<PropertyKey, never>;
        Returns: { category: string; total: number; pending: number }[];
      };
      is_gallery_admin: {
        Args: Record<PropertyKey, never>;
        Returns: boolean;
      };
    };
    Enums: { [_ in never]: never };
    CompositeTypes: { [_ in never]: never };
  };
};
