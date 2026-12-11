import { bindPasswordWarning } from './password_warning.js';
import { LOGIN_PAGE_PATH, register } from './session.js';

const form = document.getElementById('register-form');
const message = document.getElementById('register-message');
const submitButton = form.querySelector('button[type="submit"]');
const updatePasswordWarning = bindPasswordWarning(
  form.elements.password, form.elements.username, document.getElementById('register-password-warning'),
);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  updatePasswordWarning();
  const { username, password, confirmPassword } = Object.fromEntries(new FormData(form));
  message.textContent = '';
  if (password !== confirmPassword) {
    message.textContent = '两次输入的密码不一致。';
    form.elements.confirmPassword.focus();
    return;
  }

  submitButton.disabled = true;
  try {
    await register(username.trim(), password, confirmPassword);
    window.location.replace(`${LOGIN_PAGE_PATH}?registered=1`);
  } catch (error) {
    message.textContent = error instanceof Error ? error.message : '注册失败，请稍后重试。';
    submitButton.disabled = false;
  }
});
