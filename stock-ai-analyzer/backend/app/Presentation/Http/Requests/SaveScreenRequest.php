<?php

declare(strict_types=1);

namespace App\Presentation\Http\Requests;

use App\Domain\Terminal\Models\SavedScreen;
use Illuminate\Foundation\Http\FormRequest;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Validator;

/**
 * A saved `EQS` screen (P8-14). Each filter is checked against its field's kind: numbers take
 * `gte`/`lte` with a number, text and yes/no fields take `eq` with a string or a boolean.
 */
final class SaveScreenRequest extends FormRequest
{
    /**
     * @return array<string, mixed>
     */
    public function rules(): array
    {
        $fields = [...SavedScreen::NUMBER_FIELDS, ...SavedScreen::TEXT_FIELDS, ...SavedScreen::BOOLEAN_FIELDS];

        return [
            // Letters, digits, spaces and dashes: it is typed after `EQS` in the command bar.
            'name' => ['required', 'string', 'max:40', 'regex:/^[A-Za-z0-9][A-Za-z0-9 _-]*$/'],
            'filters' => ['present', 'array', 'max:'.SavedScreen::MAX_FILTERS],
            'filters.*' => ['array:field,op,value'],
            'filters.*.field' => ['required', Rule::in($fields)],
            'filters.*.op' => ['required', Rule::in(['gte', 'lte', 'eq'])],
            'filters.*.value' => ['present'],
            'sort' => ['sometimes', 'nullable', 'array:field,dir'],
            'sort.field' => ['required_with:sort', 'string', 'max:40'],
            'sort.dir' => ['required_with:sort', Rule::in(['asc', 'desc'])],
        ];
    }

    /**
     * @return list<callable(Validator): void>
     */
    public function after(): array
    {
        return [function (Validator $validator): void {
            /** @var mixed $filters */
            $filters = $this->input('filters');
            if (! is_array($filters)) {
                return;
            }
            foreach (array_values($filters) as $i => $filter) {
                if (! is_array($filter)) {
                    continue;
                }
                $field = $filter['field'] ?? null;
                $op = $filter['op'] ?? null;
                $value = $filter['value'] ?? null;
                $ok = match (true) {
                    in_array($field, SavedScreen::NUMBER_FIELDS, true) => in_array($op, ['gte', 'lte'], true) && (is_int($value) || is_float($value)),
                    in_array($field, SavedScreen::TEXT_FIELDS, true) => $op === 'eq' && is_string($value) && $value !== '' && strlen($value) <= 120,
                    in_array($field, SavedScreen::BOOLEAN_FIELDS, true) => $op === 'eq' && is_bool($value),
                    default => true, // an unknown field is already reported by rules()
                };
                if (! $ok) {
                    $validator->errors()->add("filters.{$i}", 'This operator or value does not fit the field.');
                }
            }
        }];
    }

    /**
     * @return array{name: string, filters: list<array{field: string, op: string, value: mixed}>, sort: array{field: string, dir: string}|null}
     */
    public function screen(): array
    {
        /** @var array{name: string, filters: list<array{field: string, op: string, value: mixed}>, sort?: array{field: string, dir: string}|null} $data */
        $data = $this->validated();

        return ['name' => trim($data['name']), 'filters' => $data['filters'], 'sort' => $data['sort'] ?? null];
    }
}
