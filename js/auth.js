
import { supabase } from './supabase.js';

// T5: Auth page UI, tab switching, password visibility, and inline validation.

const tabLogin = document.getElementById('tab-login');
const tabSignup = document.getElementById('tab-signup');
const loginForm = document.getElementById('login-form');
const signupForm = document.getElementById('signup-form');
const authHeading = document.getElementById('auth-heading');
const authSubheading = document.getElementById('auth-subheading');
const authSwitchText = document.getElementById('auth-switch-text');
const authSwitchBtn = document.getElementById('auth-switch-btn');

let activeTab = 'login';

function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function setFieldError(inputId, message) {
  const input = document.getElementById(inputId);
  const errorEl = document.getElementById(`${inputId}-error`);

  if (errorEl) errorEl.textContent = message;

  if (input) {
    input.classList.toggle('is-invalid', Boolean(message));
    input.setAttribute('aria-invalid', message ? 'true' : 'false');
  }
}

function setText(id, message) {
  const el = document.getElementById(id);
  if (el) el.textContent = message;
}

function clearAllMessages() {
  document.querySelectorAll('.field-error, .form-error, .form-success')
    .forEach((el) => {
      el.textContent = '';
    });

  document.querySelectorAll('.auth-form .input').forEach((input) => {
    input.classList.remove('is-invalid');
    input.removeAttribute('aria-invalid');
  });
}

function switchTab(target) {
  if (!tabLogin || !tabSignup || !loginForm || !signupForm) return;

  activeTab = target;
  const showingLogin = target === 'login';

  tabLogin.classList.toggle('active', showingLogin);
  tabLogin.setAttribute('aria-selected', String(showingLogin));

  tabSignup.classList.toggle('active', !showingLogin);
  tabSignup.setAttribute('aria-selected', String(!showingLogin));

  loginForm.hidden = !showingLogin;
  signupForm.hidden = showingLogin;

  if (authHeading) {
    authHeading.textContent = showingLogin
      ? 'Welcome back'
      : 'Create your account';
  }

  if (authSubheading) {
    authSubheading.textContent = showingLogin
      ? 'Log in to check your messages and friend requests.'
      : 'Takes a minute. Set up your hobbies and start connecting.';
  }

  if (authSwitchText && authSwitchBtn) {
    authSwitchText.textContent = showingLogin
      ? 'New to Linkup?'
      : 'Already have an account?';

    authSwitchBtn.textContent = showingLogin
      ? 'Create an account'
      : 'Log in';
  }

  document.title = showingLogin
    ? 'Log in — Linkup'
    : 'Sign up — Linkup';

  clearAllMessages();
}

// Tabs and bottom switch link
if (tabLogin && tabSignup) {
  tabLogin.addEventListener('click', () => switchTab('login'));
  tabSignup.addEventListener('click', () => switchTab('signup'));
}

if (authSwitchBtn) {
  authSwitchBtn.addEventListener('click', () => {
    switchTab(activeTab === 'login' ? 'signup' : 'login');
  });
}

// Show / Hide password toggle
document.querySelectorAll('.toggle-password').forEach((btn) => {
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.target);
    if (!input) return;

    const show = input.type === 'password';

    input.type = show ? 'text' : 'password';
    btn.classList.toggle('is-visible', show);
    btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    btn.setAttribute('aria-pressed', String(show));
  });
});

// Clear field error immediately as user types
document.querySelectorAll('.auth-form .input').forEach((input) => {
  input.addEventListener('input', () => {
    setFieldError(input.id, '');
  });
});

// Log in validation
if (loginForm) {
  loginForm.addEventListener('submit', (event) => {
    event.preventDefault();
    clearAllMessages();

    const email = document.getElementById('login-email').value.trim();
    const password = document.getElementById('login-password').value;

    let valid = true;

    if (!isValidEmail(email)) {
      setFieldError('login-email', 'Please enter a valid email address.');
      valid = false;
    }

    if (password.length < 6) {
      setFieldError(
        'login-password',
        'Password must be at least 6 characters.'
      );
      valid = false;
    }

    if (!valid) return;

    setText(
      'login-form-success',
      'Looks good — Supabase login connects in T6.'
    );
  });
}

// Sign up validation
if (signupForm) {
  signupForm.addEventListener('submit', (event) => {
    event.preventDefault();
    clearAllMessages();

    const fullName = document.getElementById('signup-name').value.trim();
    const email = document.getElementById('signup-email').value.trim();
    const password = document.getElementById('signup-password').value;

    let valid = true;

    if (!fullName) {
      setFieldError('signup-name', 'Please enter your full name.');
      valid = false;
    }

    if (!isValidEmail(email)) {
      setFieldError('signup-email', 'Please enter a valid email address.');
      valid = false;
    }

    if (password.length < 6) {
      setFieldError(
        'signup-password',
        'Password must be at least 6 characters.'
      );
      valid = false;
    }

    if (!valid) return;

    setText(
      'signup-form-success',
      'Looks good — Supabase sign-up connects in T6.'
    );
  });
}

// Exported logout function for Navbar
export async function logout() {
  try {
    const { error } = await supabase.auth.signOut();

    if (error) throw error;

    // Redirect to the Linkup landing page after logout.
    window.location.replace(
      new URL('../index.html', import.meta.url).href
    );
  } catch (error) {
    console.error('Logout failed:', error);
    alert('Unable to log out. Please try again.');
  }
}

// ============================================================
// GOOGLE LOGIN (T7 — Tulsi)
// Add the click listener for #google-login-btn using
// supabase.auth.signInWithOAuth below this block.
// ============================================================
