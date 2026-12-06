<?php

/**
 * OAuth 2.0 Configuration
 * 
 * Google: https://console.cloud.google.com/apis/credentials
 * X (Twitter): https://developer.x.com/en/portal/dashboard
 * 
 * ⚠️ 本番デプロイ前に CLIENT_ID / CLIENT_SECRET を設定すること
 */

// Google OAuth 2.0
if (!defined('GOOGLE_CLIENT_ID'))     define('GOOGLE_CLIENT_ID', getenv('GOOGLE_CLIENT_ID') ?: '');
if (!defined('GOOGLE_CLIENT_SECRET')) define('GOOGLE_CLIENT_SECRET', getenv('GOOGLE_CLIENT_SECRET') ?: '');
define('GOOGLE_REDIRECT_URI', BASE_URL . '/oauth_callback.php?provider=google');

// X (Twitter) OAuth 2.0
if (!defined('TWITTER_CLIENT_ID'))     define('TWITTER_CLIENT_ID', getenv('TWITTER_CLIENT_ID') ?: '');
if (!defined('TWITTER_CLIENT_SECRET')) define('TWITTER_CLIENT_SECRET', getenv('TWITTER_CLIENT_SECRET') ?: '');
define('TWITTER_REDIRECT_URI', BASE_URL . '/oauth_callback.php?provider=twitter');

if (!defined('NOCOSIL_CLIENT_ID')) define('NOCOSIL_CLIENT_ID', 'zukan');
if (!defined('NOCOSIL_CLIENT_SECRET')) define('NOCOSIL_CLIENT_SECRET', getenv('NOCOSIL_CLIENT_SECRET') ?: '');
define('NOCOSIL_REDIRECT_URI', BASE_URL . '/oauth_callback.php?provider=nocosil');
define('NOCOSIL_AUTHORIZE_URL', 'https://nocosil.com/api/oauth/authorize');
define('NOCOSIL_TOKEN_URL', 'https://nocosil.com/api/oauth/token');
define('NOCOSIL_USERINFO_URL', 'https://nocosil.com/api/oauth/userinfo');
define('NOCOSIL_BIND_URL', 'https://nocosil.com/api/oauth/zukan/bind');
define('NOCOSIL_UNLINK_URL', 'https://nocosil.com/api/oauth/zukan/unlink');

// OAuth enabled check
function isOAuthEnabled(string $provider): bool
{
    switch ($provider) {
        case 'google':
            return !empty(GOOGLE_CLIENT_ID) && !empty(GOOGLE_CLIENT_SECRET);
        case 'twitter':
            return !empty(TWITTER_CLIENT_ID) && !empty(TWITTER_CLIENT_SECRET);
        case 'nocosil':
            return NOCOSIL_CLIENT_ID === 'zukan' && !empty(NOCOSIL_CLIENT_SECRET);
        default:
            return false;
    }
}
