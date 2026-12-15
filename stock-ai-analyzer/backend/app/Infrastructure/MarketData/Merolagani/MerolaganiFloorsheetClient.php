<?php

declare(strict_types=1);

namespace App\Infrastructure\MarketData\Merolagani;

use Carbon\CarbonImmutable;
use Closure;
use GuzzleHttp\Cookie\CookieJar;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Factory as HttpFactory;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Sleep;

/**
 * Walks one session of merolagani's floorsheet (P8-20), page by page.
 *
 * `Floorsheet.aspx` is an ASP.NET WebForms page: the date filter and each further page are form
 * postbacks that must send back the previous page's hidden state (`__VIEWSTATE` and friends) and
 * keep the session cookie. Requests are spaced by `spacingMs`, the same courtesy the price sync
 * keeps; a full day is 80–175 pages.
 *
 * The spike behind this is written up in docs/planning/phase-8-terminal.md (P8-19).
 */
final readonly class MerolaganiFloorsheetClient
{
    private const string PATH = 'Floorsheet.aspx';

    private const string FIELD = 'ctl00$ContentPlaceHolder1$';

    /**
     * After a connection failure or a 5xx, wait this long and try once more before giving up.
     * The HTTP client's own retries are a second apart, which a short outage outlasts: on
     * 2026-11-30 a 10-hour backfill stopped at day 24 on one 30-second gap, while the evening
     * price sync was hitting the same site.
     */
    public const int RETRY_AFTER_MS = 120_000;

    public function __construct(
        private HttpFactory $http,
        private string $baseUrl,
        private int $timeout,
        private int $connectTimeout,
        private int $retries,
        private int $retryDelayMs,
        private string $userAgent,
        private int $spacingMs,
        private int $retryAfterMs = self::RETRY_AFTER_MS,
    ) {}

    /**
     * Every page of one session, handed to `$onPage` as it arrives so a whole day is never held in
     * memory. Without a date, the latest session merolagani shows.
     *
     * @param  Closure(FloorsheetPage): void  $onPage
     * @param  (Closure(): void)|null  $beforeRequest  run before every request, e.g. to wait while
     *                                                 the price sync is using the same site
     * @return FloorsheetPage|null the first page, or null when merolagani has no floorsheet for the date
     *
     * @throws MerolaganiUnavailable
     */
    public function walk(?CarbonImmutable $date, Closure $onPage, ?Closure $beforeRequest = null): ?FloorsheetPage
    {
        $cookies = new CookieJar;
        $filter = $date?->format('m/d/Y') ?? '';

        $page = FloorsheetPage::parse($this->send($cookies, null, $beforeRequest));
        if ($date !== null && ! $page->session?->isSameDay($date)) {
            $this->pause();
            $page = FloorsheetPage::parse($this->send($cookies, $this->postback($page, 'lbtnSearchFloorsheet', $filter), $beforeRequest));
        }

        // A holiday, or a date merolagani does not hold: it answers with no rows or another day.
        $session = $page->session;
        if ($page->records === 0 || $session === null || ($date !== null && ! $session->isSameDay($date))) {
            return null;
        }

        $first = $page;
        $onPage($page);

        for ($n = 2; $n <= $first->pages; $n++) {
            $this->pause();
            $fields = $this->postback($page, 'PagerControl1$btnPaging', $filter);
            $fields[self::FIELD.'PagerControl1$hdnCurrentPage'] = (string) $n;
            $page = FloorsheetPage::parse($this->send($cookies, $fields, $beforeRequest));

            if ($page->currentPage() !== $n || $page->session === null || ! $page->session->isSameDay($session)) {
                throw MerolaganiUnavailable::malformed('floorsheet', "asked for page {$n}, got page {$page->currentPage()} of {$page->session?->toDateString()}");
            }
            $onPage($page);
        }

        return $first;
    }

    /**
     * The form a postback sends: the page's own hidden state, the control that fired, and the
     * filter boxes (the date kept on every page, so the server keeps filtering by it).
     *
     * @return array<string, string>
     */
    private function postback(FloorsheetPage $page, string $control, string $date): array
    {
        return [
            ...$page->hidden,
            '__EVENTTARGET' => 'ctl00$ContentPlaceHolder1$'.$control,
            '__EVENTARGUMENT' => '',
            self::FIELD.'ASCompanyFilter$txtAutoSuggest' => '',
            self::FIELD.'txtBuyerBrokerCodeFilter' => '',
            self::FIELD.'txtSellerBrokerCodeFilter' => '',
            self::FIELD.'txtFloorsheetDateFilter' => $date,
        ];
    }

    /**
     * One request, tried again once after `retryAfterMs` if the site cannot be reached or answers
     * 5xx. A 4xx is not retried: that is the site saying no, and asking again would be rude.
     *
     * @param  array<string, string>|null  $form  null for the first GET
     * @param  (Closure(): void)|null  $before
     *
     * @throws MerolaganiUnavailable
     */
    private function send(CookieJar $cookies, ?array $form, ?Closure $before = null): string
    {
        for ($attempt = 1; ; $attempt++) {
            if ($before !== null) {
                $before();
            }
            try {
                $request = $this->request()->withOptions(['cookies' => $cookies]);
                $response = $form === null ? $request->get(self::PATH) : $request->asForm()->post(self::PATH, $form);
            } catch (ConnectionException $e) {
                if ($attempt === 1) {
                    Sleep::for($this->retryAfterMs)->milliseconds();

                    continue;
                }
                throw MerolaganiUnavailable::transport('floorsheet', $e->getMessage());
            }

            if ($response->serverError() && $attempt === 1) {
                Sleep::for($this->retryAfterMs)->milliseconds();

                continue;
            }
            if (! $response->successful()) {
                throw MerolaganiUnavailable::status('floorsheet', $response->status());
            }

            return $response->body();
        }
    }

    private function pause(): void
    {
        if ($this->spacingMs > 0) {
            Sleep::for($this->spacingMs)->milliseconds();
        }
    }

    private function request(): PendingRequest
    {
        return $this->http
            ->baseUrl($this->baseUrl)
            ->timeout($this->timeout)
            ->connectTimeout($this->connectTimeout)
            ->retry($this->retries, $this->retryDelayMs, throw: false)
            ->withHeaders([
                'User-Agent' => $this->userAgent,
                'Accept' => 'text/html,application/xhtml+xml',
                'Referer' => rtrim($this->baseUrl, '/').'/'.self::PATH,
            ]);
    }
}
