<?php

// Only what differs from Sanctum's defaults (the package merges the rest).
return [

    // No cap counted from sign-in: each sign-in has its own expiry (12 hours, or 7 days with
    // "Keep me signed in", restarted on every use; see AuthController). Old tokens without
    // an expiry still stop after 7 days (AppServiceProvider).
    'expiration' => null,

];
