const env = require('../../config/env');
const authService = require('./auth.service');
const asyncHandler = require('../../utils/asyncHandler');
const { sendSuccess } = require('../../utils/response');
const { parseDurationMs } = require('../../utils/token');

const isProd = env.NODE_ENV === 'production';

const getRefreshCookieOptions = () => ({
  httpOnly: true,
  secure: isProd,
  sameSite: isProd ? 'none' : 'lax',
  path: '/api/v1/auth',
  maxAge: parseDurationMs(env.REFRESH_TOKEN_EXPIRES),
});

const signup = asyncHandler(async (req, res) => {
  const { fullName, email, password, role } = req.body;
  const user = await authService.signup({ fullName, email, password, role });

  sendSuccess(res, user, 201, 'User registered successfully');
});

const login = asyncHandler(async (req, res) => {
  const { email, password } = req.body;
  const result = await authService.login({ email, password });

  res.cookie('refreshToken', result.refreshToken, getRefreshCookieOptions());

  sendSuccess(
    res,
    {
      accessToken: result.accessToken,
      user: result.user,
    },
    200,
    'Logged in successfully'
  );
});

const refresh = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;

  const result = await authService.refresh(refreshToken);

  res.cookie('refreshToken', result.refreshToken, getRefreshCookieOptions());

  sendSuccess(
    res,
    {
      accessToken: result.accessToken,
    },
    200,
    'Token refreshed successfully'
  );
});

const logout = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.refreshToken || req.body?.refreshToken;
  await authService.logout(refreshToken);

  res.clearCookie('refreshToken', {
    httpOnly: true,
    secure: isProd,
    sameSite: isProd ? 'none' : 'lax',
    path: '/api/v1/auth',
  });
  sendSuccess(res, null, 200, 'Logged out successfully');
});

const getMe = asyncHandler(async (req, res) => {
  const user = await authService.getMe(req.user.id);
  sendSuccess(res, user, 200, 'Current user retrieved successfully');
});

module.exports = {
  signup,
  login,
  refresh,
  logout,
  getMe,
};
