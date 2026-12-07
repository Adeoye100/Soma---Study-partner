export interface ValidationResult {
  isValid: boolean;
  errors: string[];
}

export interface PasswordValidationState {
  length: boolean;
  uppercase: boolean;
  lowercase: boolean;
  number: boolean;
  specialChar: boolean;
}

export const validateEmail = (email: string): { isValid: boolean; error?: string } => {
  if (!email.trim()) {
    return { isValid: false, error: 'Email is required' };
  }
  
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return { isValid: false, error: 'Please enter a valid email address' };
  }
  
  if (email.length > 254) {
    return { isValid: false, error: 'Email address is too long' };
  }
  
  return { isValid: true };
};

export const validatePassword = (password: string, isSignup: boolean = false): { isValid: boolean; error?: string } => {
  if (!password) {
    return { isValid: false, error: 'Password is required' };
  }
  
  if (isSignup && password.length < 8) {
    return { isValid: false, error: 'Password must be at least 8 characters' };
  }
  
  return { isValid: true };
};

export const validateUsername = (username: string): { isValid: boolean; error?: string } => {
  if (!username.trim()) {
    return { isValid: false, error: 'Username is required' };
  }
  
  if (username.trim().length < 2) {
    return { isValid: false, error: 'Username must be at least 2 characters' };
  }
  
  // Check for invalid characters
  const invalidChars = /[^a-zA-Z0-9_-]/;
  if (invalidChars.test(username)) {
    return { isValid: false, error: 'Username can only contain letters, numbers, underscores, and hyphens' };
  }
  
  return { isValid: true };
};

export const validateGender = (gender: string): { isValid: boolean; error?: string } => {
  const validGenders = ['male', 'female', 'other'];
  if (!validGenders.includes(gender)) {
    return { isValid: false, error: 'Please select a valid gender' };
  }
  
  return { isValid: true };
};

export const calculatePasswordStrength = (password: string): PasswordValidationState => {
  return {
    length: password.length >= 8,
    uppercase: /[A-Z]/.test(password),
    lowercase: /[a-z]/.test(password),
    number: /[0-9]/.test(password),
    specialChar: /[^A-Za-z0-9]/.test(password),
  };
};

export const validatePasswordStrength = (password: string): ValidationResult => {
  const errors: string[] = [];
  
  if (password.length < 8) {
    errors.push('Password must be at least 8 characters long');
  }
  
  if (!/[A-Z]/.test(password)) {
    errors.push('Password must contain at least one uppercase letter');
  }
  
  if (!/[a-z]/.test(password)) {
    errors.push('Password must contain at least one lowercase letter');
  }
  
  if (!/[0-9]/.test(password)) {
    errors.push('Password must contain at least one number');
  }
  
  if (!/[^A-Za-z0-9]/.test(password)) {
    errors.push('Password must contain at least one special character');
  }
  
  return {
    isValid: errors.length === 0,
    errors
  };
};

export const validateForm = (
  isSignup: boolean,
  email: string,
  password: string,
  username?: string,
  gender?: string
): ValidationResult => {
  const errors: string[] = [];
  
  // Email validation
  const emailValidation = validateEmail(email);
  if (!emailValidation.isValid) {
    errors.push(emailValidation.error!);
  }
  
  // Password validation
  const passwordValidation = validatePassword(password, isSignup);
  if (!passwordValidation.isValid) {
    errors.push(passwordValidation.error!);
  }
  
  // Additional signup validations
  if (isSignup) {
    if (username) {
      const usernameValidation = validateUsername(username);
      if (!usernameValidation.isValid) {
        errors.push(usernameValidation.error!);
      }
    } else {
      errors.push('Username is required');
    }
    
    if (gender) {
      const genderValidation = validateGender(gender);
      if (!genderValidation.isValid) {
        errors.push(genderValidation.error!);
      }
    } else {
      errors.push('Gender selection is required');
    }
  }
  
  return { isValid: errors.length === 0, errors };
};

import { humanizeError } from './errorMessages';

export const formatAuthError = (error: any): string => {
  const message = typeof error?.message === 'string' ? error.message : '';
  if (/rate limit|too many requests/i.test(message)) {
    return 'Too many sign-in attempts. Wait a moment and try again.';
  } else if (/invalid login credentials|invalid credentials/i.test(message)) {
    return 'That email or password does not match our records. Check both and try again.';
  } else if (/user already registered|already in use/i.test(message)) {
    return 'An account with this email already exists. Try signing in instead.';
  } else if (/email not confirmed/i.test(message)) {
    return 'Check your inbox and confirm your email before signing in.';
  } else if (/password should be at least/i.test(message)) {
    return 'Use a password with at least 8 characters.';
  } else if (/invalid email/i.test(message)) {
    return 'Enter a valid email address.';
  } else if (/signup disabled/i.test(message)) {
    return 'New sign-ups are paused right now. Try signing in with an existing account.';
  } else if (/provider not enabled/i.test(message)) {
    return 'Google sign-in is not available right now. Sign in with your email and password instead.';
  } else {
    return humanizeError(error, 'auth_signin');
  }
};

/**
 * Validates a redirect URL to prevent Open Redirect and XSS attacks.
 * Only allowed internal routes are permitted.
 * 
 * @param redirect The redirect path to validate
 * @param defaultRedirect The default path to use if the redirect is invalid
 * @returns A safe, validated redirect path
 */
export const validateRedirect = (redirect: string | null | undefined, defaultRedirect: string = '/app'): string => {
  if (!redirect) return defaultRedirect;

  // List of allowed internal routes (exact or prefixes)
  const allowedRoutes = [
    '/app',
    '/dashboard',
    '/profile',
    '/settings',
    '/exams',
    '/history',
    '/login',
    '/signup'
  ];

  // Robust check: Must start with / and not be a protocol-relative URL (//)
  // This prevents redirecting to external domains (e.g., //google.com)
  // and XSS via javascript: or data: URIs
  if (!redirect.startsWith('/') || redirect.startsWith('//')) {
    console.warn(`Blocked potentially unsafe or external redirect to: ${redirect}`);
    return defaultRedirect;
  }

  // Optional: Check if the base path is in the allowed list
  // Extract the base path (e.g., /app/settings -> /app)
  const basePath = redirect.split('?')[0].split('#')[0];
  
  // If we want a strict check against allowedRoutes
  const isAllowed = allowedRoutes.some(route => 
    basePath === route || basePath.startsWith(`${route}/`)
  );

  if (isAllowed) {
    return redirect;
  }

  console.warn(`Blocked unauthorized redirect path: ${redirect}`);
  return defaultRedirect;
};