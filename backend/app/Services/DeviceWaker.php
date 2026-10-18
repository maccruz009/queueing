<?php

namespace App\Services;

use App\Models\Display;
use RuntimeException;

/**
 * Sends Wake-on-LAN to a TV/kiosk PC and records it (status "waking", Activity entry).
 * Shared by the Wake buttons in Admin and the scheduled auto wake.
 */
class DeviceWaker
{
    public function __construct(private WakeOnLan $wol) {}

    /** @throws RuntimeException when there's no MAC address or the packet couldn't be sent */
    public function wake(Display $display, string $by, ?int $userId = null): void
    {
        if (! $display->mac) {
            throw new RuntimeException("Add the MAC address of {$display->name} to use Wake.");
        }

        $this->wol->send($display->mac, $display->ip);

        $display->forceFill(['wake_sent_at' => now(), 'last_state' => 'waking'])->save();
        $display->log('woken', 'Woken by '.$by, 'info', $userId);
    }
}
