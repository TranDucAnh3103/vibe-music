package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"regexp"
	"strings"
)

type MusicSource struct {
	ID           string   `json:"id"`
	Name         string   `json:"name"`
	URL          string   `json:"url"`
	Username     string   `json:"username"`
	PasswordFile string   `json:"password_file"`
	AllowedUsers []string `json:"allowed_users"`
	password     string
}

var sourceID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,23}$`)

func loadMusicSources(path string) ([]MusicSource, error) {
	if path == "" {
		return nil, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, errors.New("could not read GONIC_LIBRARIES_FILE")
	}
	var sources []MusicSource
	if err := json.Unmarshal(data, &sources); err != nil || len(sources) > 12 {
		return nil, errors.New("GONIC_LIBRARIES_FILE must be a JSON array of up to 12 libraries")
	}
	seen := make(map[string]bool)
	for i := range sources {
		source := &sources[i]
		base, err := url.Parse(source.URL)
		if !sourceID.MatchString(source.ID) || seen[source.ID] || strings.TrimSpace(source.Name) == "" ||
			len(source.Name) > 100 || source.Username == "" || source.PasswordFile == "" || len(source.AllowedUsers) == 0 ||
			err != nil || base.Host == "" || (base.Scheme != "http" && base.Scheme != "https") || base.RawQuery != "" ||
			base.User != nil || base.Fragment != "" {
			return nil, fmt.Errorf("invalid Gonic library entry %d", i+1)
		}
		password, err := os.ReadFile(source.PasswordFile)
		if err != nil || strings.TrimSpace(string(password)) == "" {
			return nil, fmt.Errorf("could not read password for Gonic library entry %d", i+1)
		}
		source.password = strings.TrimSpace(string(password))
		seen[source.ID] = true
	}
	return sources, nil
}

func (s MusicSource) ClientConfig(base Config) Config {
	base.GonicBaseURL = strings.TrimRight(s.URL, "/")
	base.GonicUser, base.GonicPassword = s.Username, s.password
	base.MusicSources = nil
	base.MusicRootDir = "" // The remote catalog does not share the local music mount.
	return base
}
