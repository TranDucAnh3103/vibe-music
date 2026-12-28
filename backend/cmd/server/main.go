package main

import (
	"os"

	"github.com/mypop-music/mypop-music/backend/internal/app"
)

func main() {
	os.Exit(app.Run(os.Args[1:]))
}
