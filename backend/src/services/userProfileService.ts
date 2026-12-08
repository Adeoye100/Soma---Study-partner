import { createClient, SupabaseClient } from '@supabase/supabase-js';
import sharp from 'sharp';
import { config } from '@/config';
import { cacheService } from '@/infrastructure/cache';
import { DatabaseError } from '@/middleware/errorHandler';
import { logger } from '@/shared/utils/logger';

function detectImageMagicType(buffer: Buffer): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (!buffer || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  // WEBP: RIFF....WEBP
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

/**
 * Validate uploaded avatar bytes by magic bytes (never trusting client MIME type)
 * and re-encode via sharp to strip EXIF metadata and neutralize polyglot payloads.
 */
export async function validateAndSanitizeAvatarBuffer(
  fileBuffer: Buffer
): Promise<{ buffer: Buffer; mimeType: string; ext: string }> {
  const detected = detectImageMagicType(fileBuffer);
  if (!detected) {
    throw new Error('Avatar file magic bytes did not match PNG, JPEG, or WEBP');
  }

  const reencoded = await sharp(fileBuffer, { limitInputPixels: 25_000_000 })
    .rotate()
    .resize(256, 256, { fit: 'cover', withoutEnlargement: true })
    .webp({ quality: 85 })
    .toBuffer();

  return {
    buffer: reencoded,
    mimeType: 'image/webp',
    ext: 'webp',
  };
}

export interface UserProfile {
  id: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  country: string | null;
  total_exams: number;
  average_score: number;
  best_score: number;
  current_streak: number;
  longest_streak: number;
  subjects_studied?: string[];
  badges?: string[];
  rank?: number;
}

export interface ProfileUpdate {
  display_name?: string;
  username?: string;
  country?: string;
  avatar_url?: string;
}

const createSupabaseAdmin = (): SupabaseClient => {
  return createClient(config.supabaseUrl, config.supabaseServiceKey || config.supabaseAnonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { 'X-Client-Info': 'soma-profile-service' } }
  });
};

export class UserProfileService {
  static async getProfile(userId: string): Promise<UserProfile> {
    const cacheKey = `user:profile:${userId}`;
    return cacheService.cacheResponse(cacheKey, async () => {
      const supabase = createSupabaseAdmin();

      const { data: profile, error } = await supabase
        .from('user_profiles')
        .select('*')
        .eq('id', userId)
        .single();

      if (error && error.code !== 'PGRST116') {
        throw new DatabaseError(`Failed to fetch profile: ${error.message}`);
      }

      if (!profile) {
        return {
          id: userId,
          username: null,
          display_name: null,
          avatar_url: null,
          country: null,
          total_exams: 0,
          average_score: 0,
          best_score: 0,
          current_streak: 0,
          longest_streak: 0,
          subjects_studied: [],
          badges: [],
          rank: 0
        };
      }

      const { data: examResults } = await supabase
        .from('exam_results')
        .select('exam_id, exams!inner(title)')
        .eq('user_id', userId);

      const subjects = [...new Set((examResults || []).map((r: any) => r.exams?.title?.split(' - ')[0]).filter(Boolean))];

      const badges = this.calculateBadges(profile);

      const { data: allProfiles } = await supabase
        .from('user_profiles')
        .select('id, average_score')
        .order('average_score', { ascending: false });

      const rank = (allProfiles || []).findIndex((p: any) => p.id === userId) + 1;

      return {
        ...profile,
        subjects_studied: subjects,
        badges,
        rank: rank || 0
      };
    }, { ttl: 300 });
  }

  static async updateProfile(userId: string, updates: ProfileUpdate): Promise<UserProfile> {
    const supabase = createSupabaseAdmin();

    const { data, error } = await supabase
      .from('user_profiles')
      .update({ ...updates, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .select()
      .single();

    if (error) {
      throw new DatabaseError(`Failed to update profile: ${error.message}`);
    }

    await cacheService.invalidateKey(`user:profile:${userId}`);

    return data;
  }

  static async uploadAvatar(userId: string, fileBuffer: Buffer, _mimeType: string): Promise<string> {
    const supabase = createSupabaseAdmin();
    const sanitized = await validateAndSanitizeAvatarBuffer(fileBuffer);

    const storagePath = `${userId}/avatar-${Date.now()}.${sanitized.ext}`;

    const { error: uploadError } = await supabase.storage
      .from('avatars')
      .upload(storagePath, sanitized.buffer, {
        contentType: sanitized.mimeType,
        upsert: true
      });

    if (uploadError) {
      logger.error('[UserProfileService] Avatar storage upload failed', {
        userId,
        error: uploadError.message,
      });
      throw new DatabaseError(`Failed to upload avatar: ${uploadError.message}`);
    }

    const { data: urlData } = supabase.storage
      .from('avatars')
      .getPublicUrl(storagePath);

    const avatarUrl = urlData.publicUrl;

    await this.updateProfile(userId, { avatar_url: avatarUrl });

    return avatarUrl;
  }

  private static calculateBadges(profile: any): string[] {
    const badges: string[] = [];
    if (profile.total_exams >= 1) badges.push('First Exam');
    if (profile.total_exams >= 10) badges.push('Dedicated Learner');
    if (profile.total_exams >= 50) badges.push('Exam Master');
    if (profile.best_score >= 90) badges.push('Top Scorer');
    if (profile.best_score === 100) badges.push('Perfect Score');
    if (profile.longest_streak >= 7) badges.push('Week Warrior');
    if (profile.longest_streak >= 30) badges.push('Monthly Champion');
    if (profile.current_streak >= 5) badges.push('On Fire');
    return badges;
  }
}

export default UserProfileService;
