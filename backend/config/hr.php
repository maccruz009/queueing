<?php

// HR (mwc_hr) is the employee directory. Reached through the host, not HR's Docker
// network: this stack's service names (app, mysql, node, scheduler) are the same as HR's.
return [
    'url'     => env('HR_API_URL', 'http://host.docker.internal:8033/api'),
    'key'     => env('HR_API_KEY'),
    'timeout' => (int) env('HR_API_TIMEOUT', 5),
];
