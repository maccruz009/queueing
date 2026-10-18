<?php

namespace App\Http\Controllers;

use App\Models\Display;
use App\Models\Media;
use App\Models\PlaylistItem;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

/** Admin → Displays → Media & playlists: the ad media library. */
class MediaController extends Controller
{
    public const MIMES = 'image/jpeg,image/png,image/webp,image/gif,video/mp4,video/webm';

    /** Saved extension per detected type, never the uploaded name's (e.g. "x.html"). */
    private const EXTENSIONS = [
        'image/jpeg' => 'jpg', 'image/png' => 'png', 'image/webp' => 'webp', 'image/gif' => 'gif',
        'video/mp4' => 'mp4', 'video/webm' => 'webm',
    ];

    public function index(): JsonResponse
    {
        $usedIn = PlaylistItem::query()
            ->selectRaw('media_id, COUNT(DISTINCT playlist_id) AS n')
            ->groupBy('media_id')
            ->pluck('n', 'media_id');

        return response()->json(Media::query()->latest('id')->get()->map(fn (Media $m) => $this->present($m, (int) ($usedIn[$m->id] ?? 0))));
    }

    public function store(Request $request): JsonResponse
    {
        $request->validate([
            'file' => ['required', 'file', 'mimetypes:'.self::MIMES, 'max:1048576'], // 1 GB
            'duration_sec' => ['nullable', 'integer', 'min:0', 'max:86400'],
        ], [
            'file.mimetypes' => 'Upload JPG, PNG, WebP, GIF, MP4 or WebM files.',
            'file.max' => 'Files can be up to 1 GB.',
            'file.uploaded' => 'The upload failed. The file may be larger than the server allows.',
        ]);

        $file = $request->file('file');
        $mime = $file->getMimeType();
        $type = str_starts_with($mime, 'video/') ? 'video' : 'image';
        $stored = Str::uuid()->toString().'.'.(self::EXTENSIONS[$mime] ?? ($type === 'video' ? 'mp4' : 'jpg'));

        $root = config('displays.media_root');
        File::ensureDirectoryExists($root);
        $size = $file->getSize();
        $file->move($root, $stored);

        $media = Media::create([
            'name' => mb_substr($file->getClientOriginalName(), 0, 255),
            'path' => 'media/'.$stored,
            'type' => $type,
            'mime' => $mime,
            'size_bytes' => $size,
            'duration_sec' => $type === 'video' ? $request->integer('duration_sec') ?: null : null,
            'uploaded_by' => $request->user()->id,
        ]);

        return response()->json($this->present($media, 0), 201);
    }

    public function destroy(Media $media): JsonResponse
    {
        $playlistIds = PlaylistItem::query()->where('media_id', $media->id)->pluck('playlist_id')->unique();
        File::delete(config('displays.media_root').'/'.basename($media->path));
        $media->delete(); // cascades its playlist items
        Display::query()->whereIn('playlist_id', $playlistIds)->increment('settings_version');

        return response()->json(null, 204);
    }

    private function present(Media $m, int $usedIn): array
    {
        return [
            'id' => $m->id,
            'name' => $m->name,
            'type' => $m->type,
            'url' => $m->url(),
            'size_mb' => round($m->size_bytes / 1048576, 1),
            'size_bytes' => $m->size_bytes,
            'duration_sec' => $m->duration_sec,
            'used_in' => $usedIn,
            'uploaded_at' => $m->created_at->toIso8601String(),
        ];
    }
}
