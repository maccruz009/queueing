/** Admin → About. Bump APP_VERSION here (and in package.json) on each release. */
export const APP_NAME = 'MEDQ'
export const APP_VERSION = '3.0.0'
export const DEVELOPER = 'Mac Cruz'
export const DEV_STARTED = '2026-02-02'
export const DEPLOYED = '2026-10-19'

/**
 * [group, icon, [[name, detail, logo], …]] — major versions only, so this doesn't go stale on
 * minor updates. Logos are the official ones, stored in public/logos (works offline): Devicon
 * (MIT) except MeshCentral (its own favicon). No logo → a Material icon name instead.
 */
export const TECH_STACK = [
  ['Backend', 'dns', [
    ['PHP 8.2', 'Server language', '/logos/php.svg'],
    ['Laravel 12', 'Web framework and API', '/logos/laravel.svg'],
    ['Laravel Sanctum', 'Sign-in and device tokens', '/logos/laravel.svg'],
  ]],
  ['Frontend', 'web', [
    ['React 19', 'Admin, staff, kiosk and TV screens', '/logos/react.svg'],
    ['React Router 7', 'Page navigation', '/logos/reactrouter.svg'],
    ['Vite 8', 'Build tool and dev server', '/logos/vitejs.svg'],
    ['Axios', 'Talks to the API', '/logos/axios.svg'],
  ]],
  ['Database', 'database', [['MySQL', 'Tickets, departments, users, reports (MariaDB 10.11)', '/logos/mysql.svg']]],
  ['Infrastructure', 'deployed_code', [
    ['Docker Compose', 'Runs every service on the server PC', '/logos/docker.svg'],
    ['Node.js 22', 'Serves the screens', '/logos/nodejs.svg'],
  ]],
  ['Device management', 'devices', [
    ['MeshCentral 1.2', 'Remote access to TV and kiosk PCs', '/logos/meshcentral.png'],
    ['Wake-on-LAN relay', 'Turns TVs and kiosks on automatically', 'power_settings_new'],
  ]],
]
