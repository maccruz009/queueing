<?php

return [
    // Where uploaded ad media is written. Mounted from frontend/public/media so
    // Vite serves it (with HTTP Range, which video seeking/looping needs).
    'media_root' => env('MEDIA_ROOT', base_path('public_media')),

    // Wake-on-LAN: extra broadcast addresses (comma separated). The TV's own
    // /24 broadcast (e.g. 192.168.30.255 for 192.168.30.61) is always added.
    'wol_broadcast' => array_filter(array_map('trim', explode(',', env('WOL_BROADCAST', '255.255.255.255')))),
    'wol_ports' => array_map('intval', array_filter(explode(',', env('WOL_PORTS', '9,7')))),

    // When the app runs in Docker Desktop, broadcasts can't reach the LAN from the
    // container, so a small relay on the Windows host sends them (tools/wol-relay).
    'wol_relay_url' => env('WOL_RELAY_URL'),
    'wol_relay_token' => env('WOL_RELAY_TOKEN'),

    // Pairing codes shown on an unpaired TV.
    'pairing_minutes' => (int) env('DISPLAY_PAIRING_MINUTES', 30),
];
