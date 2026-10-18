<?php

namespace App\Services;

use Illuminate\Support\Facades\Http;
use InvalidArgumentException;
use RuntimeException;
use Throwable;

/** Sends Wake-on-LAN "magic packets" (6×FF + 16× the MAC) over UDP broadcast. */
class WakeOnLan
{
    public static function normalizeMac(string $mac): string
    {
        $hex = strtoupper(preg_replace('/[^0-9A-Fa-f]/', '', $mac));
        if (strlen($hex) !== 12) {
            throw new InvalidArgumentException('MAC address must have 12 hex digits.');
        }

        return implode(':', str_split($hex, 2));
    }

    public static function packet(string $mac): string
    {
        $bin = hex2bin(str_replace(':', '', self::normalizeMac($mac)));

        return str_repeat("\xFF", 6).str_repeat($bin, 16);
    }

    /** Broadcast targets: the TV's /24 subnet broadcast plus configured ones. */
    public function targets(?string $ip): array
    {
        $targets = config('displays.wol_broadcast', []);
        if ($ip && preg_match('/^(\d+\.\d+\.\d+)\.\d+$/', $ip, $m)) {
            array_unshift($targets, $m[1].'.255');
        }

        return array_values(array_unique($targets));
    }

    /**
     * @return list<string> the "address:port" targets the packet was sent to
     */
    public function send(string $mac, ?string $ip = null): array
    {
        if ($relay = config('displays.wol_relay_url')) {
            return $this->sendViaRelay($relay, $mac, $ip);
        }

        $packet = self::packet($mac);
        $sent = [];
        $context = stream_context_create(['socket' => ['so_broadcast' => true]]);

        foreach ($this->targets($ip) as $address) {
            foreach (config('displays.wol_ports', [9, 7]) as $port) {
                $socket = @stream_socket_client("udp://{$address}:{$port}", $errno, $error, 1, STREAM_CLIENT_CONNECT, $context);
                if ($socket && @fwrite($socket, $packet) === strlen($packet)) {
                    $sent[] = "{$address}:{$port}";
                }
                if ($socket) {
                    fclose($socket);
                }
            }
        }

        if (! $sent) {
            throw new RuntimeException('The wake signal could not be sent from the server.');
        }

        return $sent;
    }

    /** Ask the Windows-host relay (tools/wol-relay) to broadcast the packet on the LAN. */
    private function sendViaRelay(string $relay, string $mac, ?string $ip): array
    {
        try {
            $res = Http::timeout(4)
                ->withHeaders(['X-Relay-Token' => (string) config('displays.wol_relay_token')])
                ->post(rtrim($relay, '/').'/wake', ['mac' => self::normalizeMac($mac), 'ip' => $ip]);
        } catch (Throwable) {
            throw new RuntimeException('The wake relay on the server PC is not running. Start tools/wol-relay/start-wol-relay.bat.');
        }

        if ($res->status() === 401) {
            throw new RuntimeException('The wake relay rejected the request. WOL_RELAY_TOKEN in backend/.env must match tools/wol-relay/wol_relay.token.');
        }
        if (! $res->successful() || ! $res->json('sent')) {
            throw new RuntimeException('The wake relay could not send the wake signal.');
        }

        return $res->json('sent');
    }
}
