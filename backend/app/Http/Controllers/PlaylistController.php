<?php

namespace App\Http\Controllers;

use App\Models\Display;
use App\Models\Playlist;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

class PlaylistController extends Controller
{
    public function index(): JsonResponse
    {
        $playlists = Playlist::query()
            ->with(['items.media:id,name,type,duration_sec,path', 'displays:id,name,playlist_id'])
            ->orderBy('id')
            ->get();

        return response()->json($playlists->map(fn (Playlist $p) => $this->present($p)));
    }

    public function store(Request $request): JsonResponse
    {
        $data = $request->validate(['name' => ['required', 'string', 'max:100']]);
        $playlist = Playlist::create(['name' => trim($data['name'])]);

        return response()->json($this->present($playlist->load(['items.media', 'displays'])), 201);
    }

    /** Replace the name and the full ordered item list. */
    public function update(Request $request, Playlist $playlist): JsonResponse
    {
        $data = $request->validate([
            'name' => ['sometimes', 'required', 'string', 'max:100'],
            'sync_boards' => ['sometimes', 'boolean'],
            'items' =>['sometimes', 'array', 'max:100'],
            'items.*.media_id' => ['required', 'integer', Rule::exists('media', 'id')],
            'items.*.seconds' => ['nullable', 'integer', 'between:3,120'],
        ], ['name.required' => 'Enter a playlist name.']);

        DB::transaction(function () use ($playlist, $data) {
            if (isset($data['name'])) {
                $playlist->update(['name' => trim($data['name'])]);
            }
            if (array_key_exists('sync_boards', $data) && $playlist->sync_boards !== (bool) $data['sync_boards']) {
                $playlist->update(['sync_boards' => (bool) $data['sync_boards']]);
                Display::query()->where('playlist_id', $playlist->id)->increment('settings_version');
            }
            if (array_key_exists('items', $data)) {
                $playlist->items()->delete();
                foreach (array_values($data['items']) as $i => $item) {
                    $playlist->items()->create(['media_id' => $item['media_id'], 'position' => $i + 1, 'seconds' => $item['seconds'] ?? null]);
                }
                Display::query()->where('playlist_id', $playlist->id)->increment('settings_version');
            }
        });

        return response()->json($this->present($playlist->fresh(['items.media', 'displays'])));
    }

    public function destroy(Playlist $playlist): JsonResponse
    {
        Display::query()->where('playlist_id', $playlist->id)->increment('settings_version');
        $playlist->delete(); // displays fall back to "No playlist" (FK null on delete)

        return response()->json(null, 204);
    }

    private function present(Playlist $p): array
    {
        $items = $p->items->filter(fn ($i) => $i->media)->values();

        return [
            'id' => $p->id,
            'name' => $p->name,
            'sync_boards' => (bool) $p->sync_boards,
            'sync_ready' => Playlist::syncable($items),
            'items' =>$items->map(fn ($i) => [
                'media_id' => $i->media_id,
                'seconds' => $i->seconds,
            ]),
            'loop_sec' => $items->sum(fn ($i) => $i->media->type === 'video' ? (int) $i->media->duration_sec : ($i->seconds ?: 8)),
            'displays' => $p->displays->map(fn ($d) => ['id' => $d->id, 'name' => $d->name])->values(),
        ];
    }
}
