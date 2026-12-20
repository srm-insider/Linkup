
import { supabase } from './supabase.js';
import { requireAuth } from './guard.js';

const DEFAULT_AVATAR =
  'https://ui-avatars.com/api/?name=User&background=6c63ff&color=fff';

let currentProfile = null;
let isOwnProfile = false;

const elements = {
  name: document.getElementById('profileName'),
  username: document.getElementById('profileUsername'),
  bio: document.getElementById('profileBio'),
  avatar: document.getElementById('profileAvatar'),
  cover: document.getElementById('coverImage'),
  hobbies: document.getElementById('profileHobbies'),
  movie: document.getElementById('profileMovie'),
  song: document.getElementById('profileSong'),

  editButton: document.getElementById('editProfileBtn'),
  formSection: document.getElementById('editProfileForm'),
  form: document.getElementById('profileForm'),
  cancelButton: document.getElementById('cancelEditBtn'),
  saveButton: document.getElementById('saveProfileBtn'),

  fullName: document.getElementById('fullName'),
  usernameInput: document.getElementById('username'),
  bioInput: document.getElementById('bio'),
  hobbiesInput: document.getElementById('hobbies'),
  movieInput: document.getElementById('favMovie'),
  songInput: document.getElementById('favSong'),
  avatarInput: document.getElementById('avatarUrl')
};

document.addEventListener('DOMContentLoaded', loadProfile);

async function loadProfile() {
  try {
    const auth = await requireAuth();

    if (!auth?.user) {
      return;
    }

    const userId = new URLSearchParams(window.location.search).get('id');

    const profileId = userId || auth.user.id;

    isOwnProfile = profileId === auth.user.id;

    const { data, error } = await supabase
      .from('profiles')
      .select(
        'id, username, full_name, avatar_url, bio, hobbies, fav_movie, fav_song, onboarded'
      )
      .eq('id', profileId)
      .maybeSingle();

    if (error) {
      throw error;
    }

    if (!data) {
      elements.name.textContent = 'Profile not found';
      elements.username.textContent = '';
      elements.bio.textContent = 'This profile could not be found.';
      return;
    }

    currentProfile = data;

    displayProfile(currentProfile);

    elements.editButton.hidden = !isOwnProfile;

  } catch (error) {
    console.error('Error loading profile:', error);
    alert('Unable to load your profile. Please try again.');
  }
}

function displayProfile(profile) {
  elements.name.textContent = profile.full_name || 'User';

  elements.username.textContent =
    `@${profile.username || 'user'}`;

  elements.bio.textContent =
    profile.bio || 'No bio added yet.';

  elements.avatar.src =
    profile.avatar_url || DEFAULT_AVATAR;

  elements.avatar.onerror = () => {
    elements.avatar.src = DEFAULT_AVATAR;
  };

  elements.movie.textContent =
    profile.fav_movie || 'Not added yet';

  elements.song.textContent =
    profile.fav_song || 'Not added yet';

  displayHobbies(profile.hobbies || []);
}

function displayHobbies(hobbies) {
  elements.hobbies.innerHTML = '';

  const validHobbies = Array.isArray(hobbies)
    ? hobbies.filter(hobby => hobby && hobby.trim())
    : [];

  if (validHobbies.length === 0) {
    elements.hobbies.textContent = 'No interests added yet.';
    return;
  }

  validHobbies.forEach(hobby => {
    const chip = document.createElement('span');

    chip.className = 'hobby-chip';
    chip.textContent = hobby;

    elements.hobbies.appendChild(chip);
  });
}

elements.editButton.addEventListener('click', () => {
  if (!currentProfile || !isOwnProfile) return;

  elements.fullName.value = currentProfile.full_name || '';
  elements.usernameInput.value = currentProfile.username || '';
  elements.bioInput.value = currentProfile.bio || '';

  elements.hobbiesInput.value =
    (currentProfile.hobbies || []).join(', ');

  elements.movieInput.value = currentProfile.fav_movie || '';
  elements.songInput.value = currentProfile.fav_song || '';

  elements.avatarInput.value = currentProfile.avatar_url || '';

  elements.formSection.hidden = false;

  elements.formSection.scrollIntoView({
    behavior: 'smooth'
  });
});

elements.cancelButton.addEventListener('click', () => {
  elements.form.reset();
  elements.formSection.hidden = true;
});

elements.form.addEventListener('submit', async event => {
  event.preventDefault();

  if (!currentProfile || !isOwnProfile) return;

  const fullName = elements.fullName.value.trim();
  const username = elements.usernameInput.value.trim();
  const bio = elements.bioInput.value.trim();

  const hobbies = elements.hobbiesInput.value
    .split(',')
    .map(hobby => hobby.trim())
    .filter(Boolean);

  const favMovie = elements.movieInput.value.trim();
  const favSong = elements.songInput.value.trim();
  const avatarUrl = elements.avatarInput.value.trim();

  if (!fullName || !username) {
    alert('Full name and username are required.');
    return;
  }

  if (!/^[a-zA-Z0-9_]+$/.test(username)) {
    alert('Username can contain only letters, numbers and underscores.');
    return;
  }

  if (avatarUrl) {
    try {
      const parsedUrl = new URL(avatarUrl);

      if (!['http:', 'https:'].includes(parsedUrl.protocol)) {
        throw new Error('Invalid URL');
      }
    } catch {
      alert('Please enter a valid profile photo URL.');
      return;
    }
  }

  const updatedProfile = {
    full_name: fullName,
    username,
    bio,
    hobbies,
    fav_movie: favMovie,
    fav_song: favSong,
    avatar_url: avatarUrl || null
  };

  elements.saveButton.disabled = true;
  elements.saveButton.textContent = 'Saving...';

  try {
    const { data, error } = await supabase
      .from('profiles')
      .update(updatedProfile)
      .eq('id', currentProfile.id)
      .select(
        'id, username, full_name, avatar_url, bio, hobbies, fav_movie, fav_song, onboarded'
      )
      .single();

    if (error) {
      if (error.code === '23505') {
        throw new Error('This username is already taken.');
      }

      throw error;
    }

    currentProfile = data;

    displayProfile(currentProfile);

    elements.formSection.hidden = true;
    elements.form.reset();

    alert('Profile updated successfully!');

  } catch (error) {
    console.error('Profile update failed:', error);
    alert(error.message || 'Unable to update profile. Please try again.');

  } finally {
    elements.saveButton.disabled = false;
    elements.saveButton.textContent = 'Save Changes';
  }
});
