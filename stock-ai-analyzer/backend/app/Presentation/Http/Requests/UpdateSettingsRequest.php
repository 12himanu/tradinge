<?php

declare(strict_types=1);

namespace App\Presentation\Http\Requests;

use App\Domain\Shared\Enums\TradingStyle;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;

/**
 * Account settings that feed the engine's sizing and viability gates (docs/05-api-spec.md).
 */
final class UpdateSettingsRequest extends FormRequest
{
    /** Panel grids the terminal offers; mirrored in frontend features/terminal/layout.ts. */
    public const array TERMINAL_LAYOUTS = ['single', 'split', 'focus', 'quad'];

    /** Security-context groups a panel can join; `none` keeps the panel on its own symbol. */
    public const array TERMINAL_LINKS = ['amber', 'blue', 'green', 'none'];

    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        return [
            'account_size' => ['sometimes', 'nullable', 'numeric', 'gt:0', 'max:1000000000'],
            'currency' => ['sometimes', 'string', 'size:3'],
            'risk_per_trade_pct' => ['sometimes', 'numeric', 'gt:0', 'max:10'],
            'max_position_pct' => ['sometimes', 'numeric', 'gt:0', 'max:100'],
            'default_style' => ['sometimes', Rule::enum(TradingStyle::class)],
            'min_rr_override' => ['sometimes', 'nullable', 'numeric', 'gte:1', 'max:10'],

            // The /terminal workspace (P8-01): its grid and what each panel shows. Replaced whole.
            'terminal' => ['sometimes', 'array:layout,panels'],
            'terminal.layout' => ['required_with:terminal', Rule::in(self::TERMINAL_LAYOUTS)],
            'terminal.panels' => ['required_with:terminal', 'array', 'min:1', 'max:4'],
            'terminal.panels.*' => ['array:fn,symbol,link,args'],
            'terminal.panels.*.fn' => ['required', 'string', 'regex:/^[A-Z]{1,8}$/'],
            'terminal.panels.*.symbol' => ['present', 'nullable', 'string', 'max:20'],
            'terminal.panels.*.link' => ['required', Rule::in(self::TERMINAL_LINKS)],
            'terminal.panels.*.args' => ['sometimes', 'nullable', 'string', 'max:120'],
        ];
    }

    /**
     * @return array<string, mixed>
     */
    public function settings(): array
    {
        /** @var array<string, mixed> $validated */
        $validated = $this->validated();

        return $validated;
    }
}
