<?php

namespace App\Services\Hr;

use RuntimeException;

/** HR didn't answer, or answered something we can't use. */
class HrUnreachable extends RuntimeException {}
